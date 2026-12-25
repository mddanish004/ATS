import {
  DEFAULT_MATCHING_WEIGHTS,
  type DimensionScores,
  type Job,
  type MatchEvidence,
  type MatchingWeights,
  type OrgSettings,
  type ParsedResumeData,
} from "@/db/schema";

export type MatchCandidateInput = {
  fullName: string;
  headline: string | null;
  summary: string | null;
  totalExperienceYears: number | null;
  skills: Array<{ name: string; normalized?: string; evidence?: string }>;
  experiences: Array<{ companyName: string; jobTitle: string; description: string | null }>;
  parsed: ParsedResumeData | null;
};

export type MatchJobInput = Pick<
  Job,
  | "title"
  | "description"
  | "responsibilities"
  | "requiredSkills"
  | "preferredSkills"
  | "educationRequirements"
  | "minExperience"
  | "maxExperience"
>;

export type MatchResult = {
  overallScore: number;
  dimensions: DimensionScores;
  matchedSkills: string[];
  missingEvidence: string[];
  explanations: MatchEvidence[];
  limitations: string[];
  summary: string;
  modelVersion: string;
  weights: MatchingWeights;
};

const SKILL_ALIASES: Record<string, string> = {
  js: "javascript",
  javascript: "javascript",
  ts: "typescript",
  typescript: "typescript",
  reactjs: "react",
  "react.js": "react",
  react: "react",
  nextjs: "next.js",
  "next.js": "next.js",
  nodejs: "node.js",
  "node.js": "node.js",
  node: "node.js",
  postgres: "postgresql",
  postgresql: "postgresql",
  k8s: "kubernetes",
  kubernetes: "kubernetes",
  "google cloud": "gcp",
  gcp: "gcp",
  powerbi: "power bi",
  "power bi": "power bi",
  ml: "machine learning",
  "machine learning": "machine learning",
  dl: "deep learning",
  "deep learning": "deep learning",
  rest: "rest apis",
  "rest api": "rest apis",
  "rest apis": "rest apis",
  cicd: "ci/cd",
  "ci/cd": "ci/cd",
  "ci cd": "ci/cd",
  "spring boot": "spring boot",
  springboot: "spring boot",
  tailwind: "tailwind css",
  "tailwind css": "tailwind css",
  "github actions": "github actions",
};

export function normalizeSkill(raw: string): string {
  const base = raw.toLowerCase().trim().replace(/\s+/g, " ");
  return SKILL_ALIASES[base] ?? base;
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "will", "have",
  "has", "our", "you", "your", "their", "they", "them", "into", "using", "used", "use", "over",
  "across", "including", "strong", "experience", "experienced", "years", "year", "ability",
  "skills", "skill", "role", "team", "teams", "work", "working", "well", "plus", "etc", "such",
  "who", "can", "all", "any", "not", "but", "or", "to", "of", "in", "on", "at", "by", "as",
  "is", "be", "an", "a", "we", "it", "its", "job", "candidate", "candidates", "requirements",
  "responsibilities", "preferred", "required", "senior", "junior", "mid",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#./\s-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[./-]+|[./-]+$/g, ""))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function lexicalCosine(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const fa = new Map<string, number>();
  for (const t of ta) fa.set(t, (fa.get(t) ?? 0) + 1);
  const fb = new Map<string, number>();
  for (const t of tb) fb.set(t, (fb.get(t) ?? 0) + 1);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [t, c] of fa) {
    na += c * c;
    const d = fb.get(t);
    if (d) dot += c * d;
  }
  for (const c of fb.values()) nb += c * c;
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v * 100) / 100));
}

function resolveWeights(settings?: OrgSettings | null): MatchingWeights {
  const configured = settings?.matchingWeights;
  const raw = configured ?? DEFAULT_MATCHING_WEIGHTS;
  const entries: Array<[keyof MatchingWeights, number]> = [
    ["required_skills", Math.max(0, Number(raw.required_skills) || 0)],
    ["experience", Math.max(0, Number(raw.experience) || 0)],
    ["role_relevance", Math.max(0, Number(raw.role_relevance) || 0)],
    ["preferred_skills", Math.max(0, Number(raw.preferred_skills) || 0)],
    ["certifications", Math.max(0, Number(raw.certifications) || 0)],
  ];
  const sum = entries.reduce((s, [, v]) => s + v, 0);
  if (sum <= 0) return DEFAULT_MATCHING_WEIGHTS;
  const result = {} as MatchingWeights;
  for (const [key, value] of entries) result[key] = value / sum;
  return result;
}

type SkillEvidenceHit = {
  requirement: string;
  found: boolean;
  strength: "strong" | "partial" | "none";
  evidence: string;
  factor: number;
};

function findSkillEvidence(req: string, cand: MatchCandidateInput, corpus: string): SkillEvidenceHit {
  const reqNorm = normalizeSkill(req);
  // 1) Structured skills with explicit evidence
  const skillRow = [
    ...cand.skills,
    ...(cand.parsed?.skills ?? []).map((s) => ({
      name: s.name,
      normalized: undefined as string | undefined,
      evidence: s.evidence,
    })),
  ].find((s) => normalizeSkill(s.normalized ?? s.name) === reqNorm);
  if (skillRow) {
    return {
      requirement: req,
      found: true,
      strength: "strong",
      evidence: skillRow.evidence?.trim() || `Listed in candidate skills: ${skillRow.name}`,
      factor: 1,
    };
  }
  // 2) Evidence in work experience descriptions
  const expHit = cand.experiences.find((e) => {
    const text = `${e.jobTitle} ${e.description ?? ""}`.toLowerCase();
    return containsSkill(text, reqNorm);
  });
  if (expHit) {
    const desc = (expHit.description ?? "").trim();
    return {
      requirement: req,
      found: true,
      strength: "partial",
      evidence: desc ? `${expHit.jobTitle} at ${expHit.companyName}: ${desc.slice(0, 220)}` : `${expHit.jobTitle} at ${expHit.companyName}`,
      factor: 0.8,
    };
  }
  // 3) Mention in summary/headline/resume corpus
  if (containsSkill(corpus.toLowerCase(), reqNorm)) {
    const idx = corpus.toLowerCase().indexOf(reqNorm);
    const snippet = corpus.slice(Math.max(0, idx - 60), idx + reqNorm.length + 80).replace(/\s+/g, " ").trim();
    return {
      requirement: req,
      found: true,
      strength: "partial",
      evidence: snippet,
      factor: 0.7,
    };
  }
  return {
    requirement: req,
    found: false,
    strength: "none",
    evidence: "No supporting evidence found in the resume",
    factor: 0,
  };
}

function containsSkill(haystackLower: string, skillNorm: string): boolean {
  const escaped = skillNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^a-z0-9+#])${escaped}([^a-z0-9+#]|$)`, "i");
  return re.test(haystackLower);
}

function scoreSkillList(
  skills: string[],
  cand: MatchCandidateInput,
  corpus: string,
): { score: number; hits: SkillEvidenceHit[] } {
  const unique = Array.from(new Set(skills.map((s) => s.trim()).filter(Boolean)));
  if (unique.length === 0) return { score: 100, hits: [] };
  const hits = unique.map((req) => findSkillEvidence(req, cand, corpus));
  const score = (hits.reduce((sum, h) => sum + h.factor, 0) / hits.length) * 100;
  return { score: clampScore(score), hits };
}

function scoreExperience(job: MatchJobInput, cand: MatchCandidateInput): { score: number; limitation: string | null } {
  const min = job.minExperience !== null ? Number(job.minExperience) : null;
  const max = job.maxExperience !== null ? Number(job.maxExperience) : null;
  let years = cand.totalExperienceYears;
  if (years === null && cand.parsed?.total_experience_years != null) {
    years = cand.parsed.total_experience_years;
  }
  if (years === null && cand.experiences.length > 0) {
    // Do not fabricate durations; only use totals that were explicitly extracted.
    years = null;
  }
  if (min === null && max === null) {
    return { score: years !== null ? 80 : 60, limitation: "Job has no configured experience range." };
  }
  if (years === null) {
    return { score: 40, limitation: "Total years of experience was not evidenced in the resume." };
  }
  if (min !== null && years < min) {
    const diff = min - years;
    return {
      score: clampScore(Math.max(0, 100 - (diff / Math.max(min, 1)) * 80)),
      limitation: `Candidate has ${years} years evidenced against a minimum of ${min} years.`,
    };
  }
  if (max !== null && years > max) {
    return {
      score: 90,
      limitation: `Candidate has ${years} years evidenced, above the configured maximum of ${max}; not penalized as a gap.`,
    };
  }
  return { score: 100, limitation: null };
}

function scoreRoleRelevance(job: MatchJobInput, cand: MatchCandidateInput): number {
  const jobText = [
    job.title,
    job.description,
    ...job.responsibilities,
    ...job.requiredSkills,
    ...job.preferredSkills,
  ].join(" ");
  const latestTitle = cand.experiences[0]?.jobTitle ?? cand.headline ?? "";
  const candidateText = [
    latestTitle,
    cand.headline ?? "",
    cand.summary ?? "",
    cand.skills.map((s) => s.name).join(" "),
    ...cand.experiences.map((e) => `${e.jobTitle} ${e.description ?? ""}`),
  ].join(" ");
  const cosine = lexicalCosine(jobText, candidateText);
  const textScore = Math.min(100, cosine * 170);

  const jobTitleTokens = new Set(tokenize(job.title));
  const candTitleTokens = new Set(tokenize(latestTitle));
  let titleScore = 35;
  if (jobTitleTokens.size > 0 && candTitleTokens.size > 0) {
    let overlap = 0;
    for (const t of jobTitleTokens) if (candTitleTokens.has(t)) overlap += 1;
    titleScore = (overlap / jobTitleTokens.size) * 100;
  }
  return clampScore(textScore * 0.6 + titleScore * 0.4);
}

function scoreCertifications(job: MatchJobInput, cand: MatchCandidateInput): { score: number; limitation: string | null } {
  const certs = cand.parsed?.certifications ?? [];
  if (certs.length === 0) {
    return { score: 0, limitation: "No certifications evidenced in the resume." };
  }
  const targets = [...job.requiredSkills, ...job.preferredSkills, job.title].map((s) => s.toLowerCase());
  const relevant = certs.some((c) => {
    const name = c.name.toLowerCase();
    return targets.some((t) => {
      const tokens = tokenize(t);
      return tokens.some((tok) => tok.length > 2 && name.includes(tok));
    });
  });
  return {
    score: relevant ? 100 : 50,
    limitation: relevant ? null : "Certifications found but none map directly to listed job skills.",
  };
}

/**
 * Deterministic, explainable matching calculation. Same stored inputs + weights
 * always yield the same scores. Never uses protected characteristics.
 */
export function computeMatch(
  job: MatchJobInput,
  cand: MatchCandidateInput,
  settings?: OrgSettings | null,
): MatchResult {
  const weights = resolveWeights(settings);
  const corpus = [
    cand.summary ?? "",
    cand.headline ?? "",
    ...cand.experiences.map((e) => `${e.jobTitle} ${e.companyName} ${e.description ?? ""}`),
    ...(cand.parsed?.work_experience ?? []).map((e) => `${e.job_title} ${e.company} ${e.description ?? ""}`),
  ].join("\n");

  const required = scoreSkillList(job.requiredSkills, cand, corpus);
  const preferred = scoreSkillList(job.preferredSkills, cand, corpus);
  const exp = scoreExperience(job, cand);
  const roleScore = scoreRoleRelevance(job, cand);
  const cert = scoreCertifications(job, cand);

  const dimensions: DimensionScores = {
    required_skills: required.score,
    experience: exp.score,
    role_relevance: roleScore,
    preferred_skills: preferred.score,
    certifications: cert.score,
  };

  const overallScore = clampScore(
    dimensions.required_skills * weights.required_skills +
      dimensions.experience * weights.experience +
      dimensions.role_relevance * weights.role_relevance +
      dimensions.preferred_skills * weights.preferred_skills +
      dimensions.certifications * weights.certifications,
  );

  const allHits = [...required.hits, ...preferred.hits];
  const matchedSkills = allHits.filter((h) => h.found).map((h) => h.requirement);
  const missingEvidence = allHits
    .filter((h) => !h.found)
    .map((h) => `${h.requirement}: no supporting evidence found in the resume`);

  const explanations: MatchEvidence[] = allHits.map((h) => ({
    requirement: h.requirement,
    resume_evidence: h.evidence,
    assessment:
      h.strength === "strong"
        ? "Strong evidence"
        : h.strength === "partial"
          ? "Partial evidence"
          : "No evidence in resume — not treated as proof of absence",
  }));

  const limitations: string[] = [
    "Match score is based on stored resume evidence and is a recommendation for human review only; it never rejects or advances a candidate.",
  ];
  if (exp.limitation) limitations.push(exp.limitation);
  if (cert.limitation) limitations.push(cert.limitation);
  if (job.requiredSkills.length === 0) limitations.push("No required skills configured; neutral required-skill score.");
  if (job.preferredSkills.length === 0) limitations.push("No preferred skills configured; neutral preferred-skill score.");

  const totalTracked = allHits.length;
  const foundCount = matchedSkills.length;
  const summary =
    totalTracked > 0
      ? `${foundCount} of ${totalTracked} listed skills have resume evidence. Overall alignment ${overallScore}/100 (required skills ${dimensions.required_skills}, experience ${dimensions.experience}, role relevance ${dimensions.role_relevance}).`
      : `Overall alignment ${overallScore}/100 based on experience and role relevance; no skills configured on the job.`;

  return {
    overallScore,
    dimensions,
    matchedSkills,
    missingEvidence,
    explanations,
    limitations,
    summary,
    modelVersion: "matching-v1.0",
    weights,
  };
}

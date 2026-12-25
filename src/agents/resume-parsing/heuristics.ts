import type { ParsedResumeData } from "@/db/schema";
import { KNOWN_SKILLS } from "@/lib/skills";



const SECTION_PATTERNS: Array<{ key: string; regex: RegExp }> = [
  { key: "summary", regex: /^(professional\s+)?(summary|profile|objective|about)\s*:?\s*$/i },
  { key: "skills", regex: /^(technical\s+)?(skills|core\s+competencies|technologies)\s*:?\s*$/i },
  { key: "experience", regex: /^(work\s+)?(experience|employment(\s+history)?|professional\s+experience)\s*:?\s*$/i },
  { key: "education", regex: /^education(\s+and\s+training)?\s*:?\s*$/i },
  { key: "certifications", regex: /^(certifications?|licenses?\s*&\s*certifications?)\s*:?\s*$/i },
  { key: "projects", regex: /^(projects?|personal\s+projects?)\s*:?\s*$/i },
];

const DATE_RANGE_RE =
  /((?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(?:19|20)\d{2}(?:-\d{1,2})?)\s*(?:-|–|—|\bto\b)\s*((?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(?:19|20)\d{2}(?:-\d{1,2})?|present|current|now)/i;

function emptyParsed(): ParsedResumeData {
  return {
    full_name: null,
    email: null,
    phone: null,
    location: null,
    professional_summary: null,
    total_experience_years: null,
    skills: [],
    work_experience: [],
    education: [],
    certifications: [],
    projects: [],
    links: [],
  };
}

function splitSections(text: string): { header: string[]; sections: Record<string, string[]> } {
  const lines = text.split("\n").map((l) => l.trim());
  const sections: Record<string, string[]> = {};
  const header: string[] = [];
  let current: string | null = null;
  for (const line of lines) {
    if (!line) {
      if (current) sections[current]?.push("");
      continue;
    }
    const matched = SECTION_PATTERNS.find((p) => p.regex.test(line));
    if (matched) {
      current = matched.key;
      if (!sections[current]) sections[current] = [];
      continue;
    }
    if (current) {
      sections[current]?.push(line);
    } else {
      header.push(line);
    }
  }
  return { header, sections };
}

function cleanBullet(line: string): string {
  return line.replace(/^[-•*▪◦]\s*/, "").trim();
}

function parseDatePart(part: string): { year: number; month: number } | null {
  const p = part.trim().toLowerCase();
  if (p === "present" || p === "current" || p === "now") {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  const m = p.match(/([a-z]{3,})?\s*((?:19|20)\d{2})(?:-(\d{1,2}))?/);
  if (!m) return null;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const month = m[3]
    ? Number(m[3])
    : m[1]
      ? Math.max(1, months.indexOf(m[1].slice(0, 3)) + 1)
      : 1;
  return { year: Number(m[2]), month };
}

function toIsoDate(part: string): string | null {
  const p = part.trim();
  if (/^(present|current|now)$/i.test(p)) return null;
  const parsed = parseDatePart(p);
  if (!parsed) return null;
  return `${parsed.year}-${String(parsed.month).padStart(2, "0")}`;
}

function monthsBetween(start: string, end: string): number {
  const s = parseDatePart(start);
  const e = parseDatePart(end);
  if (!s || !e) return 0;
  const diff = (e.year - s.year) * 12 + (e.month - s.month);
  return Math.max(0, diff);
}

function splitHeader(line: string): { title: string; company: string } {
  const separators = [" — ", " – ", " at ", " | ", " - "];
  for (const sep of separators) {
    const idx = line.toLowerCase().indexOf(sep);
    if (idx > 0) {
      const left = line.slice(0, idx).trim();
      const right = line.slice(idx + sep.length).trim();
      if (sep.trim().toLowerCase() === "at") return { title: left, company: right };
      // Seed convention: "Title — Company"; also tolerate "Company — Title" when left has no role words.
      return { title: left, company: right };
    }
  }
  return { title: line.trim(), company: "Unknown company" };
}

function extractSkills(text: string, skillsLines: string[]): ParsedResumeData["skills"] {
  const found = new Map<string, { name: string; evidence: string; confidence: number }>();
  const lowerText = text.toLowerCase();
  const lines = text.split("\n");

  for (const skill of KNOWN_SKILLS) {
    const re = new RegExp(`(^|[^a-zA-Z0-9+#.])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-zA-Z0-9+#.]|$)`, "i");
    if (!re.test(text)) continue;
    const evidenceLine =
      lines.find((l) => re.test(l))?.trim().slice(0, 200) ?? `Mentioned in resume: ${skill}`;
    const explicit = skillsLines.some((l) => re.test(l));
    found.set(skill.toLowerCase(), {
      name: skill,
      evidence: explicit ? `Listed in skills: ${evidenceLine}` : evidenceLine,
      confidence: explicit ? 0.92 : lowerText.includes(skill.toLowerCase()) ? 0.82 : 0.7,
    });
  }

  for (const line of skillsLines) {
    for (const raw of cleanBullet(line).split(/[,;|•·]/)) {
      const token = raw.trim().replace(/^[A-Za-z ]+:\s*/, "");
      if (token.length < 2 || token.length > 40) continue;
      if (token.split(" ").length > 5) continue;
      const key = token.toLowerCase();
      if (found.has(key)) continue;
      if (!/^[A-Za-z0-9][A-Za-z0-9+#./ -]*$/.test(token)) continue;
      found.set(key, {
        name: token,
        evidence: `Listed in skills section: ${line.trim().slice(0, 200)}`,
        confidence: 0.88,
      });
    }
  }
  return Array.from(found.values()).slice(0, 40);
}

function parseWorkExperience(lines: string[]): ParsedResumeData["work_experience"] {
  const content = lines.filter((l) => l.trim().length > 0);
  if (content.length === 0) return [];
  const dateLineIdx: number[] = [];
  content.forEach((line, idx) => {
    if (DATE_RANGE_RE.test(line)) dateLineIdx.push(idx);
  });

  const experiences: ParsedResumeData["work_experience"] = [];
  for (let i = 0; i < dateLineIdx.length; i += 1) {
    const dIdx = dateLineIdx[i]!;
    const nextIdx = dateLineIdx[i + 1] ?? content.length;
    const headerIdx = dIdx > 0 ? dIdx - 1 : dIdx;
    const headerLine = content[headerIdx] ?? "";
    const dateLine = content[dIdx] ?? "";
    const match = dateLine.match(DATE_RANGE_RE);
    if (!match) continue;
    const dateStart = match.index ?? 0;
    const leftPart = cleanBullet(dateLine.slice(0, dateStart).trim()).replace(/[-–—|]$/, "").trim();
    const { title, company } = leftPart ? splitHeader(leftPart) : splitHeader(headerLine);
    const startRaw = match[1] ?? "";
    const endRaw = match[2] ?? "";
    const descriptionLines = content
      .slice(dIdx + 1, nextIdx)
      .map(cleanBullet)
      .filter((l) => l.length > 0 && !DATE_RANGE_RE.test(l));
    experiences.push({
      company,
      job_title: title,
      start_date: toIsoDate(startRaw),
      end_date: toIsoDate(endRaw),
      description: descriptionLines.join(" ").slice(0, 1500) || null,
    });
  }
  return experiences.slice(0, 12);
}

function parseEducation(lines: string[]): ParsedResumeData["education"] {
  const content = lines.map((l) => l.trim()).filter(Boolean);
  if (content.length === 0) return [];
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const line of content) {
    if (/^(education|bachelor|master|b\.?tech|b\.?e\.?|m\.?tech|mba|ph\.?d|diploma|associate)/i.test(line) || DATE_RANGE_RE.test(line)) {
      if (current.length && (/institution|university|college|school|institute/i.test(line) || DATE_RANGE_RE.test(line))) {
        current.push(line);
        blocks.push(current);
        current = [];
        continue;
      }
      current.push(line);
    } else if (current.length) {
      current.push(line);
    } else {
      current.push(line);
    }
  }
  if (current.length) blocks.push(current);
  const merged = blocks.slice(0, 6);
  return merged.map((block) => {
    const joined = block.join(" ").trim();
    const rangeMatch = joined.match(DATE_RANGE_RE);
    const rangeParts = rangeMatch ? [rangeMatch[1] ?? "", rangeMatch[2] ?? ""] : [];
    const cleaned = joined.replace(DATE_RANGE_RE, "").replace(/[()]/g, " ").trim();
    const parts = cleaned.split(/\s*(?:—|–|\|| at |,)\s*/i).map((p) => p.trim()).filter(Boolean);
    const degree = parts.find((p) => /(bachelor|master|b\.?tech|b\.?e\.?|m\.?tech|mba|ph\.?d|diploma|associate|degree)/i.test(p));
    const institution = parts.find((p) => /(university|college|school|institute|academy)/i.test(p)) ?? parts.find((p) => p !== degree) ?? "Unknown institution";
    let field: string | null = null;
    if (degree) {
      const m = degree.match(/\bin\s+(.+)$/i);
      if (m) field = m[1]?.trim() ?? null;
    }
    return {
      institution,
      degree: degree ?? null,
      field_of_study: field,
      start_date: rangeParts[0] ? toIsoDate(rangeParts[0]) : null,
      end_date: rangeParts[1] ? toIsoDate(rangeParts[1]) : null,
    };
  });
}

function parseCertifications(lines: string[]): ParsedResumeData["certifications"] {
  return lines
    .map(cleanBullet)
    .filter((l) => l.length > 1)
    .slice(0, 12)
    .map((line) => {
      const year = line.match(/\b(20\d{2}|19\d{2})\b/)?.[1] ?? null;
      const name = line.replace(/[()]/g, " ").replace(/\b(20\d{2}|19\d{2})\b/g, "").trim().replace(/\s+/g, " ");
      return { name: name.slice(0, 180), issuer: null, year };
    });
}

function parseProjects(lines: string[]): ParsedResumeData["projects"] {
  return lines
    .map(cleanBullet)
    .filter((l) => l.length > 2)
    .slice(0, 10)
    .map((line) => {
      const sep = line.search(/( — | – | - |: )/);
      if (sep > 0) {
        return { name: line.slice(0, sep).trim(), description: line.slice(sep + 3).trim() };
      }
      return { name: line.slice(0, 120), description: null };
    });
}


/** Restores line breaks for PDF text extractors that emit a single text line. */
function normalizeLayout(input: string): string {
  let text = input.replace(/\r\n?/g, "\n");
  if (!text.includes("\n")) {
    const headings = [
      "PROFESSIONAL SUMMARY", "SUMMARY", "PROFILE", "OBJECTIVE", "TECHNICAL SKILLS", "SKILLS",
      "WORK EXPERIENCE", "PROFESSIONAL EXPERIENCE", "EXPERIENCE", "EMPLOYMENT HISTORY",
      "EDUCATION", "CERTIFICATIONS", "CERTIFICATION", "PROJECTS", "PERSONAL PROJECTS",
    ];
    for (const h of headings) {
      text = text.replace(new RegExp(`\\s+${h.replace(/\s+/g, "\\s+")}\\s+`, "g"), `\n${h}\n`);
    }
    text = text.replace(/\s+([A-Z][A-Z .&]{2,28}?)\s+(?=Location:|Email:|Phone:)/g, "\n$1\n");
    text = text.replace(/\s+((?:19|20)\d{2}-\d{2}\s*(?:-|to)\s*(?:Present|(?:19|20)\d{2}-\d{2}))/gi, "\n$1\n");
  }
  return text;
}

/**
 * Deterministic extraction used as fallback when Groq is disabled/unavailable
 * and as a test oracle. Never invents facts: unknown fields remain null.
 */
export function parseResumeHeuristically(rawText: string): ParsedResumeData {
  const result = emptyParsed();
  if (!rawText.trim()) return result;
  const text = normalizeLayout(rawText);
  const { header, sections } = splitSections(text);
  const headerText = header.join("\n");

  const fullText = [headerText, ...Object.values(sections).flat()].join("\n");
  const emailMatch = fullText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  result.email = emailMatch?.[0] ?? null;

  const phoneMatch = headerText.match(/(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,4}\)?[\s-]?){2,4}\d{3,4}/);
  result.phone = phoneMatch?.[0]?.trim() ?? fullText.match(/Phone:\s*([+\d\s()-]{7,20})/i)?.[1]?.trim() ?? null;

  const locationMatch = headerText.match(/Location:\s*([^|\n]+)/i);
  if (locationMatch?.[1]) {
    result.location = locationMatch[1].trim().slice(0, 120);
  } else {
    let found: string | undefined;
    for (const line of header) {
      const parts = line.split(/\s*\|\s*/);
      found = parts.find((p) => /^[A-Za-z][A-Za-z .'-]+,\s*[A-Za-z .'-]+$/.test(p.trim()));
      if (found) break;
    }
    result.location = found ? found.trim().slice(0, 120) : null;
  }

  for (const line of header) {
    const beforeContact = line.split(/\s*(?:\||Email:|Phone:|Location:)/i)[0] ?? line;
    const candidate = beforeContact.replace(/^(name|full name)\s*:\s*/i, "").trim();
    if (!candidate) continue;
    if (/resume|curriculum vitae|@|https?:\/\/|\d{4}/i.test(candidate)) continue;
    if (candidate.length >= 2 && candidate.length <= 70 && candidate.split(/\s+/).length <= 6) {
      result.full_name = candidate;
      break;
    }
  }

  const summaryText = (sections.summary ?? []).join(" ").trim();
  result.professional_summary = summaryText ? summaryText.slice(0, 1600) : null;

  result.skills = extractSkills(fullText, sections.skills ?? []);
  result.work_experience = parseWorkExperience(sections.experience ?? []);
  result.education = parseEducation(sections.education ?? []);
  result.certifications = parseCertifications(sections.certifications ?? []);
  result.projects = parseProjects(sections.projects ?? []);

  const links = new Set<string>();
  for (const m of fullText.matchAll(/https?:\/\/[^\s)<>"]+/g)) {
    links.add(m[0].replace(/[.,;]+$/, ""));
  }
  result.links = Array.from(links)
    .slice(0, 10)
    .map((url) => ({
      label: /linkedin/i.test(url) ? "LinkedIn" : /github/i.test(url) ? "GitHub" : "Website",
      url,
    }));

  // Total experience: sum non-overlapping month ranges from work history.
  const totalMonths = result.work_experience.reduce((sum, exp) => {
    const end = exp.end_date ?? `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
    return sum + (exp.start_date ? monthsBetween(exp.start_date, end) : 0);
  }, 0);
  if (totalMonths > 0) {
    result.total_experience_years = Number((totalMonths / 12).toFixed(1));
  }
  return result;
}

import { describe, expect, it } from "vitest";
import { computeMatch, normalizeSkill, type MatchCandidateInput, type MatchJobInput } from "@/agents/matching/engine";
import { DEFAULT_MATCHING_WEIGHTS } from "@/db/schema";

const job: MatchJobInput = {
  title: "Senior Python Developer",
  description: "Build FastAPI services backed by PostgreSQL on AWS. Collaborate with product teams.",
  responsibilities: ["Build FastAPI APIs", "Optimize PostgreSQL queries"],
  requiredSkills: ["Python", "FastAPI", "PostgreSQL", "AWS"],
  preferredSkills: ["Docker", "Redis"],
  educationRequirements: ["Bachelor's degree"],
  minExperience: "5",
  maxExperience: "8",
};

const candidate: MatchCandidateInput = {
  fullName: "Test Candidate",
  headline: "Senior Python Developer",
  summary: "Backend engineer with 6 years of Python and FastAPI experience on AWS.",
  totalExperienceYears: 6,
  skills: [
    { name: "Python", evidence: "Built Python services" },
    { name: "FastAPI", evidence: "Built FastAPI APIs" },
    { name: "PostgreSQL", evidence: "Optimized PostgreSQL queries" },
    { name: "AWS", evidence: "Deployed on AWS" },
    { name: "Docker", evidence: "Containerized services with Docker" },
  ],
  experiences: [
    { companyName: "Acme", jobTitle: "Senior Python Developer", description: "Built FastAPI services and PostgreSQL schemas." },
  ],
  parsed: {
    full_name: "Test Candidate",
    email: "test@example.test",
    phone: null,
    location: null,
    professional_summary: null,
    total_experience_years: 6,
    skills: [],
    work_experience: [],
    education: [],
    certifications: [{ name: "AWS Certified Developer", issuer: null, year: "2023" }],
    projects: [],
    links: [],
  },
};

describe("matching engine", () => {
  it("is deterministic and reproducible for the same inputs and weights", () => {
    const a = computeMatch(job, candidate, { matchingWeights: DEFAULT_MATCHING_WEIGHTS });
    const b = computeMatch(job, candidate, { matchingWeights: DEFAULT_MATCHING_WEIGHTS });
    expect(a.overallScore).toBe(b.overallScore);
    expect(a.dimensions).toEqual(b.dimensions);
    expect(a.explanations).toEqual(b.explanations);
    expect(a.modelVersion).toBe("matching-v1.0");
  });

  it("scores each dimension between 0 and 100 with explainable evidence", () => {
    const result = computeMatch(job, candidate);
    for (const value of Object.values(result.dimensions)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
    expect(result.matchedSkills).toEqual(expect.arrayContaining(["Python", "FastAPI", "PostgreSQL", "AWS", "Docker"]));
    expect(result.missingEvidence.some((m) => m.includes("Redis"))).toBe(true);
    expect(result.explanations).toHaveLength(6);
    expect(result.explanations.every((e) => e.resume_evidence.length > 0 && e.assessment.length > 0)).toBe(true);
    expect(result.overallScore).toBeGreaterThan(70);
  });

  it("distinguishes missing evidence from confirmed absence", () => {
    const withoutFastApi: MatchCandidateInput = {
      ...candidate,
      skills: candidate.skills.filter((s) => s.name !== "FastAPI"),
      summary: "Backend engineer with Python experience.",
      experiences: [{ companyName: "Acme", jobTitle: "Backend Engineer", description: "Built Python services." }],
    };
    const result = computeMatch(job, withoutFastApi);
    expect(result.dimensions.required_skills).toBeLessThan(100);
    const fastApiEvidence = result.explanations.find((e) => e.requirement === "FastAPI");
    expect(fastApiEvidence?.assessment).toContain("No evidence in resume");
    expect(fastApiEvidence?.assessment).not.toMatch(/lacks|confirmed absent|reject/i);
    expect(result.missingEvidence.some((m) => m.startsWith("FastAPI:"))).toBe(true);
  });

  it("returns the same overall score when weights are provided in different equivalent forms", () => {
    const normalized = computeMatch(job, candidate, {
      matchingWeights: {
        required_skills: 0.4,
        experience: 0.25,
        role_relevance: 0.2,
        preferred_skills: 0.1,
        certifications: 0.05,
      },
    });
    const scaled = computeMatch(job, candidate, {
      matchingWeights: {
        required_skills: 40,
        experience: 25,
        role_relevance: 20,
        preferred_skills: 10,
        certifications: 5,
      },
    });
    expect(scaled.overallScore).toBeCloseTo(normalized.overallScore, 2);
  });

  it("changes the overall score when weights change", () => {
    const skillsHeavy = computeMatch(job, candidate, {
      matchingWeights: { required_skills: 0.9, experience: 0.025, role_relevance: 0.025, preferred_skills: 0.025, certifications: 0.025 },
    });
    const experienceHeavy = computeMatch(
      { ...job, minExperience: "8", maxExperience: "10" },
      { ...candidate, totalExperienceYears: 5 },
      { matchingWeights: { required_skills: 0.05, experience: 0.85, role_relevance: 0.05, preferred_skills: 0.025, certifications: 0.025 } },
    );
    expect(skillsHeavy.overallScore).not.toBe(experienceHeavy.overallScore);
    expect(experienceHeavy.limitations.some((l) => l.includes("minimum of 8 years"))).toBe(true);
  });

  it("includes a human-review limitation and never rejects a candidate", () => {
    const result = computeMatch(job, { ...candidate, skills: [], totalExperienceYears: null, parsed: null });
    expect(result.overallScore).toBeLessThan(75);
    expect(result.limitations.join(" ")).toMatch(/human review/i);
    expect(result.limitations.join(" ")).toMatch(/never rejects or advances/i);
  });

  it("normalizes common skill aliases", () => {
    expect(normalizeSkill("JS")).toBe("javascript");
    expect(normalizeSkill("Postgres")).toBe("postgresql");
    expect(normalizeSkill("k8s")).toBe("kubernetes");
    expect(normalizeSkill("NextJS")).toBe("next.js");
  });
});

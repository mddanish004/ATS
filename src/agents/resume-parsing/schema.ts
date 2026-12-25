import { z } from "zod";

export const ParsedResumeSchema = z.object({
  full_name: z.string().nullable().default(null),
  email: z.string().nullable().default(null),
  phone: z.string().nullable().default(null),
  location: z.string().nullable().default(null),
  professional_summary: z.string().nullable().default(null),
  total_experience_years: z.number().min(0).max(60).nullable().default(null),
  skills: z
    .array(
      z.object({
        name: z.string().min(1),
        evidence: z.string().min(1),
        confidence: z.number().min(0).max(1),
      }),
    )
    .default([]),
  work_experience: z
    .array(
      z.object({
        company: z.string(),
        job_title: z.string(),
        start_date: z.string().nullable().default(null),
        end_date: z.string().nullable().default(null),
        description: z.string().nullable().default(null),
      }),
    )
    .default([]),
  education: z
    .array(
      z.object({
        institution: z.string(),
        degree: z.string().nullable().default(null),
        field_of_study: z.string().nullable().default(null),
        start_date: z.string().nullable().default(null),
        end_date: z.string().nullable().default(null),
      }),
    )
    .default([]),
  certifications: z
    .array(
      z.object({
        name: z.string(),
        issuer: z.string().nullable().default(null),
        year: z.string().nullable().default(null),
      }),
    )
    .default([]),
  projects: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().nullable().default(null),
      }),
    )
    .default([]),
  links: z
    .array(
      z.object({
        label: z.string().nullable().default(null),
        url: z.string(),
      }),
    )
    .default([]),
});

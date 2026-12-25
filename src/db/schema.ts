import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
  vector,
} from "drizzle-orm/pg-core";

/* -------------------------------------------------------------------------- */
/* Shared JSON types                                                           */
/* -------------------------------------------------------------------------- */

export type StaffRole = "admin" | "recruiter" | "hiring_manager";

export const STAFF_ROLES: readonly StaffRole[] = ["admin", "recruiter", "hiring_manager"];

export const PIPELINE_STAGES = [
  "applied",
  "screening",
  "interview",
  "offer",
  "hired",
] as const;
export const OPTIONAL_STAGES = [
  "resume_review",
  "recruiter_review",
  "hiring_manager_review",
  "technical_interview",
  "final_interview",
  "offer_pending",
] as const;
export const TERMINAL_STAGES = ["rejected", "withdrawn"] as const;
export const ALL_STAGES = [
  ...PIPELINE_STAGES,
  ...OPTIONAL_STAGES,
  ...TERMINAL_STAGES,
] as const;
export type Stage = (typeof ALL_STAGES)[number];

export const JOB_STATUSES = ["draft", "published", "paused", "closed", "archived"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const APPLICATION_STATUSES = ["active", "hired", "rejected", "withdrawn"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export type MatchingWeights = {
  required_skills: number;
  experience: number;
  role_relevance: number;
  preferred_skills: number;
  certifications: number;
};

export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  required_skills: 0.4,
  experience: 0.25,
  role_relevance: 0.2,
  preferred_skills: 0.1,
  certifications: 0.05,
};

export type OrgSettings = {
  matchingWeights?: MatchingWeights;
  approvalPolicy?: Partial<Record<string, boolean>>;
  retentionDays?: number;
  candidateReapply?: boolean;
  followUp?: { invitationHours?: number; recruiterFollowUpHours?: number };
  emailSender?: { name?: string; email?: string };
  ai?: { provider?: string };
  seedVersion?: string;
};

export type CandidateSkill = {
  name: string;
  normalized?: string;
  evidence?: string;
  confidence?: number;
};

export type ParsedResumeData = {
  full_name: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  professional_summary: string | null;
  total_experience_years: number | null;
  skills: Array<{ name: string; evidence: string; confidence: number }>;
  work_experience: Array<{
    company: string;
    job_title: string;
    start_date: string | null;
    end_date: string | null;
    description: string | null;
  }>;
  education: Array<{
    institution: string;
    degree: string | null;
    field_of_study: string | null;
    start_date: string | null;
    end_date: string | null;
  }>;
  certifications: Array<{ name: string; issuer: string | null; year: string | null }>;
  projects: Array<{ name: string; description: string | null }>;
  links: Array<{ label: string | null; url: string }>;
};

export type DimensionScores = {
  required_skills: number;
  experience: number;
  role_relevance: number;
  preferred_skills: number;
  certifications: number;
};

export type MatchEvidence = {
  requirement: string;
  resume_evidence: string;
  assessment: string;
};

export type MatchExplanation = {
  summary: string;
  matched_skills: string[];
  missing_evidence: string[];
  evidence: MatchEvidence[];
  limitations: string[];
  dimensions: DimensionScores;
};

export type WorkflowStatus =
  | "pending"
  | "running"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "retry_scheduled";

export type ApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "executing"
  | "executed"
  | "expired"
  | "cancelled";

export type ResumeParsingStatus =
  | "pending_upload"
  | "uploaded"
  | "pending"
  | "processing"
  | "parsed"
  | "failed"
  | "unreadable"
  | "rejected";

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/* -------------------------------------------------------------------------- */
/* 11.1 organizations                                                          */
/* -------------------------------------------------------------------------- */

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull().unique(),
    website: text("website"),
    industry: varchar("industry", { length: 100 }),
    companySize: varchar("company_size", { length: 50 }),
    logoKey: text("logo_key"),
    timezone: varchar("timezone", { length: 100 }).notNull().default("UTC"),
    settings: jsonb("settings").$type<OrgSettings>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("organizations_id_uq").on(t.id)],
);

/* -------------------------------------------------------------------------- */
/* 11.2 users (internal staff memberships; no password columns)                */
/* -------------------------------------------------------------------------- */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    authUserId: uuid("auth_user_id").notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    fullName: varchar("full_name", { length: 255 }).notNull().default(""),
    role: varchar("role", { length: 30 }).$type<StaffRole>().notNull(),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("users_org_auth_uq").on(t.organizationId, t.authUserId),
    unique("users_org_email_uq").on(t.organizationId, t.email),
    unique("users_org_id_uq").on(t.organizationId, t.id),
    index("users_auth_idx").on(t.authUserId),
    index("users_org_role_idx").on(t.organizationId, t.role),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.3 candidates                                                             */
/* -------------------------------------------------------------------------- */

export const candidates = pgTable(
  "candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    authUserId: uuid("auth_user_id"),
    fullName: varchar("full_name", { length: 255 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 50 }),
    location: text("location"),
    headline: text("headline"),
    summary: text("summary"),
    totalExperienceYears: numeric("total_experience_years", { precision: 4, scale: 1 }),
    skills: jsonb("skills").$type<CandidateSkill[]>().notNull().default([]),
    profileData: jsonb("profile_data").$type<Record<string, unknown>>().notNull().default({}),
    consentStatus: boolean("consent_status").notNull().default(false),
    consentVersion: varchar("consent_version", { length: 50 }),
    consentedAt: timestamp("consented_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("candidates_org_auth_uq").on(t.organizationId, t.authUserId),
    unique("candidates_org_id_uq").on(t.organizationId, t.id),
    index("candidates_org_email_idx").on(t.organizationId, t.email),
    index("candidates_auth_user_idx").on(t.authUserId),
    index("candidates_org_created_idx").on(t.organizationId, t.createdAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.4 jobs                                                                   */
/* -------------------------------------------------------------------------- */

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 170 }).notNull().unique(),
    department: varchar("department", { length: 150 }),
    description: text("description").notNull().default(""),
    responsibilities: jsonb("responsibilities").$type<string[]>().notNull().default([]),
    requiredSkills: jsonb("required_skills").$type<string[]>().notNull().default([]),
    preferredSkills: jsonb("preferred_skills").$type<string[]>().notNull().default([]),
    educationRequirements: jsonb("education_requirements").$type<string[]>().notNull().default([]),
    minExperience: numeric("min_experience", { precision: 4, scale: 1 }),
    maxExperience: numeric("max_experience", { precision: 4, scale: 1 }),
    location: text("location"),
    employmentType: varchar("employment_type", { length: 50 }).notNull().default("full_time"),
    workplaceType: varchar("workplace_type", { length: 50 }).notNull().default("onsite"),
    salaryMin: numeric("salary_min", { precision: 12, scale: 2 }),
    salaryMax: numeric("salary_max", { precision: 12, scale: 2 }),
    openings: integer("openings").notNull().default(1),
    status: varchar("status", { length: 30 }).$type<JobStatus>().notNull().default("draft"),
    hiringManagerId: uuid("hiring_manager_id"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    deadline: timestamp("deadline", { withTimezone: true }),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    unique("jobs_org_id_uq").on(t.organizationId, t.id),
    unique("jobs_org_slug_uq").on(t.organizationId, t.slug),
    index("jobs_org_status_idx").on(t.organizationId, t.status),
    index("jobs_public_status_idx").on(t.status, t.publishedAt),
    foreignKey({
      name: "jobs_hiring_manager_fk",
      columns: [t.organizationId, t.hiringManagerId],
      foreignColumns: [users.organizationId, users.id],
    }),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.6 resume_documents                                                       */
/* -------------------------------------------------------------------------- */

export const resumeDocuments = pgTable(
  "resume_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id").notNull(),
    objectKey: text("object_key").notNull(),
    originalFilename: text("original_filename").notNull(),
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    fileSize: bigint("file_size", { mode: "number" }).notNull(),
    checksum: varchar("checksum", { length: 128 }),
    parsingStatus: varchar("parsing_status", { length: 30 })
      .$type<ResumeParsingStatus>()
      .notNull()
      .default("pending"),
    extractedText: text("extracted_text"),
    parsedData: jsonb("parsed_data").$type<ParsedResumeData>(),
    parserVersion: varchar("parser_version", { length: 50 }),
    errorMessage: text("error_message"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("resume_documents_org_id_uq").on(t.organizationId, t.id),
    index("resume_documents_candidate_idx").on(t.organizationId, t.candidateId),
    foreignKey({
      name: "resume_documents_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.5 applications                                                           */
/* -------------------------------------------------------------------------- */

export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id").notNull(),
    jobId: uuid("job_id").notNull(),
    currentStage: varchar("current_stage", { length: 50 }).$type<Stage>().notNull().default("applied"),
    status: varchar("status", { length: 30 })
      .$type<ApplicationStatus>()
      .notNull()
      .default("active"),
    resumeDocumentId: uuid("resume_document_id"),
    source: varchar("source", { length: 100 }).notNull().default("careers_portal"),
    appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("applications_org_id_uq").on(t.organizationId, t.id),
    index("applications_org_stage_idx").on(t.organizationId, t.currentStage),
    index("applications_job_idx").on(t.organizationId, t.jobId),
    index("applications_candidate_idx").on(t.organizationId, t.candidateId),
    index("applications_org_status_idx").on(t.organizationId, t.status),
    foreignKey({
      name: "applications_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "applications_job_fk",
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: "applications_resume_fk",
      columns: [t.organizationId, t.resumeDocumentId],
      foreignColumns: [resumeDocuments.organizationId, resumeDocuments.id],
    }),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.7 – 11.10 candidate details and stage history                            */
/* -------------------------------------------------------------------------- */

export const candidateExperiences = pgTable(
  "candidate_experiences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    companyName: varchar("company_name", { length: 255 }).notNull(),
    jobTitle: varchar("job_title", { length: 255 }).notNull(),
    description: text("description"),
    startDate: varchar("start_date", { length: 20 }),
    endDate: varchar("end_date", { length: 20 }),
    isCurrent: boolean("is_current").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("candidate_experiences_idx").on(t.organizationId, t.candidateId),
    foreignKey({
      name: "candidate_experiences_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
  ],
);

export const candidateEducation = pgTable(
  "candidate_education",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    institution: varchar("institution", { length: 255 }).notNull(),
    degree: varchar("degree", { length: 255 }),
    fieldOfStudy: varchar("field_of_study", { length: 255 }),
    startDate: varchar("start_date", { length: 20 }),
    endDate: varchar("end_date", { length: 20 }),
    createdAt: createdAt(),
  },
  (t) => [
    index("candidate_education_idx").on(t.organizationId, t.candidateId),
    foreignKey({
      name: "candidate_education_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
  ],
);

export const candidateSkills = pgTable(
  "candidate_skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    skillName: varchar("skill_name", { length: 150 }).notNull(),
    normalizedSkill: varchar("normalized_skill", { length: 150 }).notNull(),
    evidence: text("evidence"),
    confidence: numeric("confidence", { precision: 4, scale: 3 }),
    sourceDocumentId: uuid("source_document_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("candidate_skills_candidate_idx").on(t.organizationId, t.candidateId),
    foreignKey({
      name: "candidate_skills_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
  ],
);

export const applicationStageHistory = pgTable(
  "application_stage_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    previousStage: varchar("previous_stage", { length: 50 }),
    newStage: varchar("new_stage", { length: 50 }).notNull(),
    reason: text("reason"),
    changedBy: uuid("changed_by"),
    changeSource: varchar("change_source", { length: 50 }).notNull().default("recruiter"),
    createdAt: createdAt(),
  },
  (t) => [
    index("stage_history_application_idx").on(t.organizationId, t.applicationId, t.createdAt),
    foreignKey({
      name: "stage_history_application_fk",
      columns: [t.organizationId, t.applicationId],
      foreignColumns: [applications.organizationId, applications.id],
    }).onDelete("cascade"),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.11 – 11.16 matching, interviews, communication, integrations             */
/* -------------------------------------------------------------------------- */

export const candidateJobMatches = pgTable(
  "candidate_job_matches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    candidateId: uuid("candidate_id").notNull(),
    jobId: uuid("job_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    overallScore: numeric("overall_score", { precision: 5, scale: 2 }).notNull(),
    dimensionScores: jsonb("dimension_scores").$type<DimensionScores>().notNull(),
    matchedSkills: jsonb("matched_skills").$type<string[]>().notNull().default([]),
    missingEvidence: jsonb("missing_evidence").$type<string[]>().notNull().default([]),
    explanations: jsonb("explanations").$type<MatchExplanation>().notNull(),
    modelVersion: varchar("model_version", { length: 100 }).notNull(),
    embeddingModel: varchar("embedding_model", { length: 150 }),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("matches_application_uq").on(t.organizationId, t.applicationId),
    index("matches_job_idx").on(t.organizationId, t.jobId),
    foreignKey({
      name: "matches_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "matches_job_fk",
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: "matches_application_fk",
      columns: [t.organizationId, t.applicationId],
      foreignColumns: [applications.organizationId, applications.id],
    }).onDelete("cascade"),
  ],
);

export const interviews = pgTable(
  "interviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    interviewerId: uuid("interviewer_id").notNull(),
    interviewType: varchar("interview_type", { length: 50 }).notNull().default("technical"),
    scheduledStart: timestamp("scheduled_start", { withTimezone: true }).notNull(),
    scheduledEnd: timestamp("scheduled_end", { withTimezone: true }).notNull(),
    timezone: varchar("timezone", { length: 100 }).notNull().default("UTC"),
    meetingUrl: text("meeting_url"),
    calendarEventId: varchar("calendar_event_id", { length: 255 }),
    status: varchar("status", { length: 30 }).notNull().default("scheduled"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("interviews_org_id_uq").on(t.organizationId, t.id),
    index("interviews_org_time_idx").on(t.organizationId, t.scheduledStart),
    index("interviews_application_idx").on(t.organizationId, t.applicationId),
    foreignKey({
      name: "interviews_application_fk",
      columns: [t.organizationId, t.applicationId],
      foreignColumns: [applications.organizationId, applications.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interviews_interviewer_fk",
      columns: [t.organizationId, t.interviewerId],
      foreignColumns: [users.organizationId, users.id],
    }),
  ],
);

export const interviewFeedback = pgTable(
  "interview_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    interviewId: uuid("interview_id").notNull(),
    interviewerId: uuid("interviewer_id").notNull(),
    rating: integer("rating"),
    feedback: text("feedback").notNull(),
    strengths: jsonb("strengths").$type<string[]>().notNull().default([]),
    concerns: jsonb("concerns").$type<string[]>().notNull().default([]),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("interview_feedback_interview_idx").on(t.organizationId, t.interviewId),
    foreignKey({
      name: "interview_feedback_interview_fk",
      columns: [t.organizationId, t.interviewId],
      foreignColumns: [interviews.organizationId, interviews.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interview_feedback_interviewer_fk",
      columns: [t.organizationId, t.interviewerId],
      foreignColumns: [users.organizationId, users.id],
    }),
  ],
);

export const communications = pgTable(
  "communications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    candidateId: uuid("candidate_id").notNull(),
    applicationId: uuid("application_id"),
    channel: varchar("channel", { length: 30 }).notNull().default("email"),
    direction: varchar("direction", { length: 20 }).notNull().default("outbound"),
    subject: text("subject"),
    body: text("body"),
    provider: varchar("provider", { length: 50 }),
    providerMessageId: varchar("provider_message_id", { length: 255 }),
    status: varchar("status", { length: 30 }).notNull().default("draft"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("communications_candidate_idx").on(t.organizationId, t.candidateId),
    index("communications_application_idx").on(t.organizationId, t.applicationId),
    foreignKey({
      name: "communications_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "communications_application_fk",
      columns: [t.organizationId, t.applicationId],
      foreignColumns: [applications.organizationId, applications.id],
    }).onDelete("set null"),
  ],
);

export const emailTemplates = pgTable(
  "email_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    category: varchar("category", { length: 50 }).notNull().default("general"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("email_templates_org_idx").on(t.organizationId),
    foreignKey({
      name: "email_templates_org_fk",
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
  ],
);

export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    provider: varchar("provider", { length: 30 }).notNull(),
    accountEmail: varchar("account_email", { length: 255 }),
    encryptedCredentials: text("encrypted_credentials"),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    connectionStatus: varchar("connection_status", { length: 30 }).notNull().default("disconnected"),
    connectedBy: uuid("connected_by"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("integrations_org_provider_uq").on(t.organizationId, t.provider),
    foreignKey({
      name: "integrations_org_fk",
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
  ],
);

/* -------------------------------------------------------------------------- */
/* Interview intelligence kits and feedback summaries                          */
/* -------------------------------------------------------------------------- */

export type InterviewQuestion = {
  question: string;
  category: "technical" | "behavioral" | "role_specific";
  what_to_look_for: string;
};

export type EvaluationRubricArea = {
  area: string;
  guidance: string;
};

export const interviewKits = pgTable(
  "interview_kits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    interviewId: uuid("interview_id").notNull(),
    questions: jsonb("questions").$type<InterviewQuestion[]>().notNull().default([]),
    evaluationRubric: jsonb("evaluation_rubric").$type<EvaluationRubricArea[]>().notNull().default([]),
    modelVersion: varchar("model_version", { length: 100 }).notNull(),
    generatedBy: uuid("generated_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("interview_kits_interview_idx").on(t.organizationId, t.interviewId),
    foreignKey({
      name: "interview_kits_interview_fk",
      columns: [t.organizationId, t.interviewId],
      foreignColumns: [interviews.organizationId, interviews.id],
    }).onDelete("cascade"),
  ],
);

export const interviewSummaries = pgTable(
  "interview_summaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    interviewId: uuid("interview_id").notNull(),
    summary: text("summary").notNull(),
    strengths: jsonb("strengths").$type<string[]>().notNull().default([]),
    concerns: jsonb("concerns").$type<string[]>().notNull().default([]),
    conflictingObservations: jsonb("conflicting_observations").$type<string[]>().notNull().default([]),
    followUpQuestions: jsonb("follow_up_questions").$type<string[]>().notNull().default([]),
    modelVersion: varchar("model_version", { length: 100 }).notNull(),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("interview_summaries_interview_idx").on(t.organizationId, t.interviewId),
    foreignKey({
      name: "interview_summaries_interview_fk",
      columns: [t.organizationId, t.interviewId],
      foreignColumns: [interviews.organizationId, interviews.id],
    }).onDelete("cascade"),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.17 – 11.24 execution, approvals, audit, copilot                          */
/* -------------------------------------------------------------------------- */

export const workflows = pgTable(
  "workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    workflowType: varchar("workflow_type", { length: 80 }).notNull(),
    triggerType: varchar("trigger_type", { length: 80 }).notNull(),
    status: varchar("status", { length: 30 }).$type<WorkflowStatus>().notNull().default("pending"),
    inputPayload: jsonb("input_payload").$type<Record<string, unknown>>().notNull().default({}),
    outputPayload: jsonb("output_payload").$type<Record<string, unknown>>().notNull().default({}),
    currentStep: varchar("current_step", { length: 100 }),
    retryCount: integer("retry_count").notNull().default(0),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("workflows_org_id_uq").on(t.organizationId, t.id),
    index("workflows_org_status_idx").on(t.organizationId, t.status),
    index("workflows_org_type_idx").on(t.organizationId, t.workflowType),
  ],
);

export const workflowSteps = pgTable(
  "workflow_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    workflowId: uuid("workflow_id").notNull(),
    stepName: varchar("step_name", { length: 100 }).notNull(),
    agentName: varchar("agent_name", { length: 80 }),
    status: varchar("status", { length: 30 }).notNull().default("pending"),
    inputPayload: jsonb("input_payload").$type<Record<string, unknown>>().notNull().default({}),
    outputPayload: jsonb("output_payload").$type<Record<string, unknown>>().notNull().default({}),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("workflow_steps_workflow_idx").on(t.organizationId, t.workflowId),
    foreignKey({
      name: "workflow_steps_workflow_fk",
      columns: [t.organizationId, t.workflowId],
      foreignColumns: [workflows.organizationId, workflows.id],
    }).onDelete("cascade"),
  ],
);

export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    workflowId: uuid("workflow_id"),
    actionType: varchar("action_type", { length: 80 }).notNull(),
    actionPayload: jsonb("action_payload").$type<Record<string, unknown>>().notNull(),
    payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
    status: varchar("status", { length: 30 }).$type<ApprovalStatus>().notNull().default("pending"),
    requestedBy: uuid("requested_by"),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    executionResult: jsonb("execution_result").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("approval_requests_org_id_uq").on(t.organizationId, t.id),
    index("approval_requests_org_status_idx").on(t.organizationId, t.status),
    foreignKey({
      name: "approval_requests_workflow_fk",
      columns: [t.organizationId, t.workflowId],
      foreignColumns: [workflows.organizationId, workflows.id],
    }).onDelete("set null"),
  ],
);

export const agentExecutions = pgTable(
  "agent_executions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    agentName: varchar("agent_name", { length: 80 }).notNull(),
    workflowId: uuid("workflow_id"),
    userId: uuid("user_id"),
    inputSummary: text("input_summary"),
    outputSummary: text("output_summary"),
    outputData: jsonb("output_data").$type<Record<string, unknown>>(),
    status: varchar("status", { length: 30 }).notNull().default("running"),
    modelName: varchar("model_name", { length: 100 }),
    tokenUsage: jsonb("token_usage").$type<Record<string, number>>(),
    latencyMs: integer("latency_ms"),
    errorMessage: text("error_message"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("agent_executions_org_time_idx").on(t.organizationId, t.startedAt),
    index("agent_executions_agent_idx").on(t.organizationId, t.agentName),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    message: text("message").notNull(),
    notificationType: varchar("notification_type", { length: 50 }).notNull().default("info"),
    isRead: boolean("is_read").notNull().default(false),
    relatedEntityType: varchar("related_entity_type", { length: 50 }),
    relatedEntityId: uuid("related_entity_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.organizationId, t.userId, t.isRead),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id"),
    actorType: varchar("actor_type", { length: 30 }).notNull().default("user"),
    action: varchar("action", { length: 120 }).notNull(),
    entityType: varchar("entity_type", { length: 60 }).notNull(),
    entityId: uuid("entity_id"),
    oldValues: jsonb("old_values").$type<Record<string, unknown>>(),
    newValues: jsonb("new_values").$type<Record<string, unknown>>(),
    ipAddress: varchar("ip_address", { length: 64 }),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_logs_org_time_idx").on(t.organizationId, t.createdAt),
    index("audit_logs_entity_idx").on(t.organizationId, t.entityType, t.entityId),
  ],
);

export const copilotConversations = pgTable(
  "copilot_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    userId: uuid("user_id").notNull(),
    title: varchar("title", { length: 255 }).notNull().default("New conversation"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("copilot_conversations_org_id_uq").on(t.organizationId, t.id),
    index("copilot_conversations_user_idx").on(t.organizationId, t.userId),
  ],
);

export const copilotMessages = pgTable(
  "copilot_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    role: varchar("role", { length: 20 }).notNull(),
    content: text("content").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("copilot_messages_conversation_idx").on(t.organizationId, t.conversationId),
    foreignKey({
      name: "copilot_messages_conversation_fk",
      columns: [t.organizationId, t.conversationId],
      foreignColumns: [copilotConversations.organizationId, copilotConversations.id],
    }).onDelete("cascade"),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.25 document_embeddings (pgvector, 768 dims = bge-base-en-v1.5)           */
/* -------------------------------------------------------------------------- */

export const documentEmbeddings = pgTable(
  "document_embeddings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    candidateId: uuid("candidate_id").notNull(),
    sourceDocumentId: uuid("source_document_id"),
    chunkIndex: integer("chunk_index").notNull(),
    chunkText: text("chunk_text").notNull(),
    embedding: vector("embedding", { dimensions: 768 }).notNull(),
    modelName: varchar("model_name", { length: 150 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("document_embeddings_candidate_idx").on(t.organizationId, t.candidateId),
    foreignKey({
      name: "document_embeddings_candidate_fk",
      columns: [t.organizationId, t.candidateId],
      foreignColumns: [candidates.organizationId, candidates.id],
    }).onDelete("cascade"),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.26 invitations                                                           */
/* -------------------------------------------------------------------------- */

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    role: varchar("role", { length: 30 }).$type<StaffRole>().notNull(),
    tokenHash: varchar("token_hash", { length: 128 }).notNull().unique(),
    invitedBy: uuid("invited_by"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("invitations_org_idx").on(t.organizationId),
    index("invitations_email_idx").on(t.organizationId, t.email),
    foreignKey({
      name: "invitations_org_fk",
      columns: [t.organizationId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
  ],
);

/* -------------------------------------------------------------------------- */
/* 11.27 outbox_events (identifiers only; cross-tenant dispatcher exempt)      */
/* -------------------------------------------------------------------------- */

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    eventType: varchar("event_type", { length: 80 }).notNull(),
    entityType: varchar("entity_type", { length: 60 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    payloadVersion: integer("payload_version").notNull().default(1),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [
    index("outbox_events_unpublished_idx").on(t.publishedAt, t.createdAt),
    index("outbox_events_org_idx").on(t.organizationId),
  ],
);

/* -------------------------------------------------------------------------- */
/* Supporting tables: idempotency, rate limits                                 */
/* -------------------------------------------------------------------------- */

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id"),
    key: varchar("key", { length: 255 }).notNull().unique(),
    actionType: varchar("action_type", { length: 80 }).notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("idempotency_keys_org_idx").on(t.organizationId)],
);

export const rateLimits = pgTable("rate_limits", {
  key: varchar("key", { length: 255 }).primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});

/* -------------------------------------------------------------------------- */
/* Inferred types                                                              */
/* -------------------------------------------------------------------------- */

export type Organization = typeof organizations.$inferSelect;
export type User = typeof users.$inferSelect;
export type Candidate = typeof candidates.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Application = typeof applications.$inferSelect;
export type ResumeDocument = typeof resumeDocuments.$inferSelect;
export type CandidateMatch = typeof candidateJobMatches.$inferSelect;
export type Interview = typeof interviews.$inferSelect;
export type InterviewFeedback = typeof interviewFeedback.$inferSelect;
export type Communication = typeof communications.$inferSelect;
export type Workflow = typeof workflows.$inferSelect;
export type WorkflowStep = typeof workflowSteps.$inferSelect;
export type ApprovalRequest = typeof approvalRequests.$inferSelect;
export type AgentExecution = typeof agentExecutions.$inferSelect;
export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type Integration = typeof integrations.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type CopilotConversation = typeof copilotConversations.$inferSelect;
export type CopilotMessage = typeof copilotMessages.$inferSelect;

export const sqlNow = sql`now()`;

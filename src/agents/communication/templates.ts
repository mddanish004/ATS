import { z } from "zod";

export const DraftEmailSchema = z.object({
  subject: z.string().min(1).max(300),
  body: z.string().min(1).max(8000),
});

export type DraftEmail = z.infer<typeof DraftEmailSchema>;

export type EmailPurpose =
  | "application_acknowledgement"
  | "interview_invitation"
  | "interview_reminder"
  | "follow_up"
  | "status_update"
  | "offer"
  | "rejection";

export type EmailDraftInput = {
  organizationName: string;
  candidateName: string;
  jobTitle: string;
  purpose: EmailPurpose;
  interview?: { startIso: string; timezone: string; interviewType: string; meetingUrl?: string | null; interviewerName?: string };
  customInstruction?: string;
  recruiterName?: string;
};

function formatDate(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "full",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toUTCString();
  }
}

/** Deterministic, policy-safe candidate emails used in mock mode and as LLM fallbacks. */
export function buildDeterministicEmail(input: EmailDraftInput): DraftEmail {
  const { organizationName, candidateName, jobTitle, purpose } = input;
  const first = candidateName.split(" ")[0] || candidateName;
  const signature = `${input.recruiterName ? `${input.recruiterName}\n` : ""}${organizationName} Recruiting`;

  switch (purpose) {
    case "application_acknowledgement":
      return {
        subject: `Application received — ${jobTitle} at ${organizationName}`,
        body: `Hello ${first},\n\nThank you for applying for the ${jobTitle} role at ${organizationName}. We have received your application and resume. Our recruiting team will review your materials and contact you about next steps.\n\nYou can track your application status in your candidate portal.\n\nBest regards,\n${signature}`,
      };
    case "interview_invitation": {
      const when = input.interview
        ? formatDate(input.interview.startIso, input.interview.timezone)
        : "a time to be confirmed";
      const link = input.interview?.meetingUrl ? `\n\nMeeting link: ${input.interview.meetingUrl}` : "";
      return {
        subject: `Interview invitation — ${jobTitle} at ${organizationName}`,
        body: `Hello ${first},\n\nWe would like to invite you to a ${input.interview?.interviewType?.replace(/_/g, " ") ?? ""} interview for the ${jobTitle} role at ${organizationName}.\n\nProposed time: ${when} (${input.interview?.timezone ?? "UTC"})${input.interview?.interviewerName ? `\nInterviewer: ${input.interview.interviewerName}` : ""}${link}\n\nPlease let us know if this time works for you or if you need an adjustment.\n\nBest regards,\n${signature}`,
      };
    }
    case "interview_reminder": {
      const when = input.interview ? formatDate(input.interview.startIso, input.interview.timezone) : "your scheduled time";
      return {
        subject: `Interview reminder — ${jobTitle} at ${organizationName}`,
        body: `Hello ${first},\n\nThis is a reminder of your upcoming interview for the ${jobTitle} role at ${organizationName} on ${when} (${input.interview?.timezone ?? "UTC"}).${input.interview?.meetingUrl ? `\n\nMeeting link: ${input.interview.meetingUrl}` : ""}\n\nBest regards,\n${signature}`,
      };
    }
    case "follow_up":
      return {
        subject: `Following up — ${jobTitle} at ${organizationName}`,
        body: `Hello ${first},\n\nWe are following up regarding the ${jobTitle} role at ${organizationName}. We would appreciate hearing from you when you have a moment so we can continue the process.\n\nBest regards,\n${signature}`,
      };
    case "status_update":
      return {
        subject: `Update on your application — ${jobTitle}`,
        body: `Hello ${first},\n\nWe wanted to share an update on your application for the ${jobTitle} role at ${organizationName}. Your application is continuing through our review process, and our team will contact you with next steps.\n\nBest regards,\n${signature}`,
      };
    case "offer":
      return {
        subject: `Next steps — ${jobTitle} at ${organizationName}`,
        body: `Hello ${first},\n\nThank you for your interest in the ${jobTitle} role at ${organizationName}. We would like to discuss the next stage of the hiring process with you. A member of our recruiting team will contact you with details.\n\nBest regards,\n${signature}`,
      };
    case "rejection":
      return {
        subject: `Update on your application — ${jobTitle}`,
        body: `Hello ${first},\n\nThank you for the time you invested in applying for the ${jobTitle} role at ${organizationName}. After careful review, we have decided not to move forward with your application at this time.\n\nWe appreciate your interest and wish you the best in your search.\n\nBest regards,\n${signature}`,
      };
  }
}

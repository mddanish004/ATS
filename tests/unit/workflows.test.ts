import { describe, expect, it } from "vitest";
import type { OutboxEvent } from "@/db/schema";
import { mapOutboxEventToWorkflow } from "@/server/workflows/dispatcher";
import { approvalHookToken } from "@/lib/approval-token";

function event(eventType: string, entityType = "entity", entityId = "00000000-0000-0000-0000-000000000001"): OutboxEvent {
  return {
    id: "00000000-0000-0000-0000-000000000099",
    organizationId: "00000000-0000-0000-0000-000000000010",
    eventType,
    entityType,
    entityId,
    payloadVersion: 1,
    publishedAt: null,
    attempts: 0,
    lastError: null,
    createdAt: new Date(),
  };
}

describe("outbox event → workflow mapping", () => {
  it("maps application, resume and job events to durable workflows with identifier-only payloads", () => {
    expect(mapOutboxEventToWorkflow(event("application.submitted", "application", "app-1"))).toEqual({
      workflowType: "application_intake",
      triggerType: "application.submitted",
      inputPayload: { applicationId: "app-1" },
    });
    expect(mapOutboxEventToWorkflow(event("resume.uploaded", "resume_document", "doc-1"))).toEqual({
      workflowType: "resume_processing",
      triggerType: "resume.uploaded",
      inputPayload: { documentId: "doc-1" },
    });
    expect(mapOutboxEventToWorkflow(event("job.published", "job", "job-1"))).toEqual({
      workflowType: "job_intelligence",
      triggerType: "job.published",
      inputPayload: { jobId: "job-1", trigger: "job.published" },
    });
  });

  it("maps stage, interview, feedback and follow-up events", () => {
    expect(mapOutboxEventToWorkflow(event("application.stage_changed"))?.workflowType).toBe("stage_change");
    expect(mapOutboxEventToWorkflow(event("interview.rescheduled"))?.inputPayload).toEqual({
      interviewId: "00000000-0000-0000-0000-000000000001",
      event: "rescheduled",
    });
    expect(mapOutboxEventToWorkflow(event("interview.feedback_submitted"))?.workflowType).toBe("feedback_summary");
    expect(mapOutboxEventToWorkflow(event("candidate.followup_due"))?.workflowType).toBe("followup");
  });

  it("does not spawn workflows for bookkeeping events", () => {
    expect(mapOutboxEventToWorkflow(event("approval.requested"))).toBeNull();
    expect(mapOutboxEventToWorkflow(event("approval.completed"))).toBeNull();
    expect(mapOutboxEventToWorkflow(event("unknown.event"))).toBeNull();
  });

  it("builds approval hook tokens scoped by approval id", () => {
    expect(approvalHookToken("abc")).toBe("approval:abc");
  });
});

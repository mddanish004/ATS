// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Alert, Badge, Button, EmptyState, StatCard } from "@/components/ui";
import { ApplyPanel } from "@/components/apply-panel";

describe("UI primitives", () => {
  it("renders buttons, alerts, stat cards and empty states accessibly", () => {
    render(
      <div>
        <Button variant="primary">Create job</Button>
        <Alert variant="error">Something failed</Alert>
        <StatCard label="Active jobs" value={5} hint="Published openings" />
        <EmptyState title="No candidates found" description="Adjust your filters." />
        <Badge>published</Badge>
      </div>,
    );
    expect(screen.getByRole("button", { name: "Create job" })).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Something failed");
    expect(screen.getByText("Active jobs")).toBeInTheDocument();
    expect(screen.getByText("No candidates found")).toBeInTheDocument();
    expect(screen.getByText("published")).toBeInTheDocument();
  });
});

describe("ApplyPanel", () => {
  const job = {
    id: "00000000-0000-0000-0000-000000000001",
    title: "Senior Python Developer",
    organizationId: "00000000-0000-0000-0000-000000000002",
    organizationName: "Acme Technologies",
  };

  it("asks signed-out visitors to sign in or register and preserves return URL", () => {
    render(
      <ApplyPanel
        job={job}
        signedIn={false}
        profileId={null}
        resumes={[]}
        nextUrl="/careers/jobs/senior-python-developer"
      />,
    );
    const signIn = screen.getByRole("link", { name: /sign in to apply/i });
    expect(signIn).toHaveAttribute(
      "href",
      "/candidate/login?next=%2Fcareers%2Fjobs%2Fsenior-python-developer",
    );
    expect(screen.getByRole("link", { name: /create candidate account/i })).toHaveAttribute("href", "/candidate/register");
  });

  it("starts signed-in candidates with no profile at the profile confirmation step", () => {
    render(
      <ApplyPanel
        job={job}
        signedIn
        sessionName="Test Candidate"
        profileId={null}
        resumes={[]}
        nextUrl="/careers/jobs/senior-python-developer"
      />,
    );
    expect(screen.getByText(/Step 1/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/i)).toHaveValue("Test Candidate");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: /continue to resume/i })).toBeInTheDocument();
  });

  it("shows resume selection and submit step once a profile exists", () => {
    render(
      <ApplyPanel
        job={job}
        signedIn
        profileId="00000000-0000-0000-0000-000000000003"
        resumes={[
          {
            id: "00000000-0000-0000-0000-000000000004",
            originalFilename: "resume.pdf",
            parsingStatus: "parsed",
            fileSize: 2048,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ]}
        nextUrl="/careers/jobs/senior-python-developer"
      />,
    );
    expect(screen.getByText(/Step 2/)).toBeInTheDocument();
    expect(screen.getByText("resume.pdf")).toBeInTheDocument();
    expect(screen.getByText(/Step 3/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /submit application/i })).toBeEnabled();
  });
});

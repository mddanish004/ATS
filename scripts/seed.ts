/**
 * Deterministic, idempotent development seed for Agentic ATS.
 * Runs ONLY against a development/test Neon branch using the owner connection.
 * Refuses to run in production. Never uses real personal data.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../src/db/schema";
import { DEFAULT_MATCHING_WEIGHTS } from "../src/db/schema";
import { computeMatch } from "../src/agents/matching/engine";
import { buildDeterministicEmail } from "../src/agents/communication/templates";
import { payloadHash } from "../src/lib/crypto";
import { buildSimpleDocx, buildSimplePdf } from "../src/lib/documents/simple-pdf";

const SEED_VERSION = "1.0.0";

function det(seed: string): string {
  const h = crypto.createHash("sha256").update(`agentic-ats-seed:${seed}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const now = new Date();
const at = (daysAgoValue: number, extraHours = 0) =>
  new Date(now.getTime() - daysAgoValue * 86_400_000 - extraHours * 3_600_000);
const fromNow = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

/* -------------------------------------------------------------------------- */
/* Seed data                                                                   */
/* -------------------------------------------------------------------------- */

type SeedRole = { title: string; company: string; start: string; end: string | null; desc: string };

type SeedCandidate = {
  email: string;
  fullName: string;
  phone: string;
  location: string;
  headline: string;
  summary: string;
  years: number;
  skills: string[];
  roles: SeedRole[];
  education: { degree: string; field: string; institution: string; start: string; end: string };
  certs: Array<{ name: string; year: string }>;
};

const CANDIDATES: SeedCandidate[] = [
  {
    email: "candidate@acme.test", fullName: "Ananya Rao", phone: "+91 98765 43210", location: "Bengaluru, India",
    headline: "Senior Python Developer", summary: "Backend engineer with 6.5 years of Python experience building FastAPI services on AWS.",
    years: 6.5, skills: ["Python", "FastAPI", "PostgreSQL", "Docker", "AWS", "Redis", "SQL"],
    roles: [
      { title: "Senior Python Developer", company: "Nimbus Labs", start: "2021-03", end: null, desc: "Built FastAPI services, tuned PostgreSQL queries and ran Docker workloads on AWS, reducing latency by 35%." },
      { title: "Software Engineer", company: "Orbit Softworks", start: "2018-07", end: "2021-02", desc: "Developed Django REST APIs and integrated Redis caching." },
    ],
    education: { degree: "B.Tech", field: "Computer Science", institution: "University of Mumbai", start: "2014-08", end: "2018-06" },
    certs: [{ name: "AWS Certified Developer Associate", year: "2023" }],
  },
  {
    email: "rohan.mehta@example.test", fullName: "Rohan Mehta", phone: "+91 98200 11223", location: "Pune, India",
    headline: "Python Developer", summary: "Python developer with 4.2 years of experience in Django, Flask and PostgreSQL.",
    years: 4.2, skills: ["Python", "Django", "Flask", "PostgreSQL", "Redis", "Docker"],
    roles: [
      { title: "Python Developer", company: "Finlytic", start: "2022-01", end: null, desc: "Maintained Django APIs and Flask microservices backed by PostgreSQL." },
      { title: "Junior Developer", company: "WebCraft", start: "2020-06", end: "2021-12", desc: "Built internal tools in Python and Redis." },
    ],
    education: { degree: "B.E.", field: "Information Technology", institution: "Pune University", start: "2016-08", end: "2020-05" },
    certs: [],
  },
  {
    email: "priya.nair@example.test", fullName: "Priya Nair", phone: "+91 98470 55667", location: "Kochi, India",
    headline: "Senior Backend Engineer", summary: "Backend engineer with 7 years of experience in Python, FastAPI, Kubernetes and AWS.",
    years: 7, skills: ["Python", "FastAPI", "Kubernetes", "Docker", "AWS", "Terraform", "PostgreSQL"],
    roles: [
      { title: "Senior Backend Engineer", company: "CloudKite", start: "2020-02", end: null, desc: "Designed FastAPI services on Kubernetes and AWS with Terraform infrastructure." },
      { title: "Software Engineer", company: "DataForge", start: "2018-01", end: "2020-01", desc: "Developed Python APIs and Docker deployments." },
    ],
    education: { degree: "B.Tech", field: "Computer Science", institution: "NIT Calicut", start: "2013-08", end: "2017-05" },
    certs: [{ name: "Certified Kubernetes Administrator", year: "2022" }],
  },
  {
    email: "candidate3@acme.test", fullName: "Arjun Verma", phone: "+91 99490 77889", location: "Hyderabad, India",
    headline: "Machine Learning Engineer", summary: "ML engineer with 5 years of experience in Python, PyTorch, TensorFlow and NLP.",
    years: 5, skills: ["Python", "Machine Learning", "TensorFlow", "PyTorch", "Pandas", "scikit-learn", "NLP", "Deep Learning"],
    roles: [
      { title: "ML Engineer", company: "VisionAI", start: "2021-06", end: null, desc: "Built NLP models with Python and PyTorch; deployed TensorFlow pipelines." },
      { title: "Data Scientist", company: "InsightLabs", start: "2019-08", end: "2021-05", desc: "Used Pandas and scikit-learn for forecasting and classification." },
    ],
    education: { degree: "M.Tech", field: "Artificial Intelligence", institution: "IIT Hyderabad", start: "2017-07", end: "2019-05" },
    certs: [{ name: "TensorFlow Developer Certificate", year: "2022" }],
  },
  {
    email: "sneha.iyer@example.test", fullName: "Sneha Iyer", phone: "+91 98860 33445", location: "Bengaluru, India",
    headline: "Lead DevOps Engineer", summary: "DevOps lead with 8 years of AWS, Kubernetes and Terraform experience.",
    years: 8, skills: ["Python", "AWS", "Docker", "Kubernetes", "Terraform", "CI/CD", "Linux", "Prometheus", "Grafana"],
    roles: [
      { title: "Lead DevOps Engineer", company: "ScaleOps", start: "2020-05", end: null, desc: "Managed AWS Kubernetes platforms with Terraform, Docker and CI/CD pipelines." },
      { title: "Cloud Engineer", company: "Skyline Systems", start: "2017-01", end: "2020-04", desc: "Automated Linux infrastructure and Prometheus monitoring." },
    ],
    education: { degree: "B.E.", field: "Computer Science", institution: "Anna University", start: "2012-08", end: "2016-05" },
    certs: [{ name: "AWS Solutions Architect Associate", year: "2023" }],
  },
  {
    email: "vikram.singh@example.test", fullName: "Vikram Singh", phone: "+91 98110 66778", location: "Gurugram, India",
    headline: "Senior Data Engineer", summary: "Data engineer with 5.5 years of Python, Airflow, Spark and Snowflake experience.",
    years: 5.5, skills: ["Python", "SQL", "Airflow", "Spark", "ETL", "Snowflake", "dbt"],
    roles: [
      { title: "Senior Data Engineer", company: "Pipely", start: "2021-01", end: null, desc: "Built Airflow pipelines in Python and Spark jobs into Snowflake with dbt." },
      { title: "Data Engineer", company: "Analytix", start: "2018-09", end: "2020-12", desc: "Developed SQL ETL processes and data quality checks." },
    ],
    education: { degree: "B.Tech", field: "Information Technology", institution: "Delhi Technological University", start: "2015-07", end: "2018-05" },
    certs: [{ name: "Snowflake SnowPro Core", year: "2022" }],
  },
  {
    email: "kavya.reddy@example.test", fullName: "Kavya Reddy", phone: "+91 90000 88990", location: "Hyderabad, India",
    headline: "Machine Learning Engineer", summary: "ML engineer with 4 years of Python, PyTorch and NLP experience.",
    years: 4, skills: ["Python", "PyTorch", "NLP", "Deep Learning", "Machine Learning", "Pandas"],
    roles: [
      { title: "ML Engineer", company: "NeuroLabs", start: "2022-04", end: null, desc: "Fine-tuned NLP models in PyTorch and built Python inference services." },
      { title: "Research Assistant", company: "AI Lab", start: "2019-06", end: "2022-03", desc: "Applied Deep Learning and Pandas for text classification." },
    ],
    education: { degree: "M.Sc", field: "Data Science", institution: "University of Hyderabad", start: "2017-07", end: "2019-05" },
    certs: [{ name: "DeepLearning.AI Specialization", year: "2021" }],
  },
  {
    email: "candidate2@acme.test", fullName: "Neha Kapoor", phone: "+91 98201 77880", location: "Mumbai, India",
    headline: "Senior Frontend Developer", summary: "Frontend engineer with 4.5 years of React, Next.js and TypeScript experience.",
    years: 4.5, skills: ["React", "Next.js", "TypeScript", "JavaScript", "Tailwind CSS", "HTML", "CSS", "GraphQL"],
    roles: [
      { title: "Senior Frontend Developer", company: "PixelWorks", start: "2021-08", end: null, desc: "Built Next.js and React applications with TypeScript, Tailwind CSS and GraphQL." },
      { title: "Frontend Developer", company: "WebNest", start: "2019-01", end: "2021-07", desc: "Developed responsive interfaces with React, JavaScript and CSS." },
    ],
    education: { degree: "B.Tech", field: "Information Technology", institution: "VJTI Mumbai", start: "2015-08", end: "2019-05" },
    certs: [{ name: "Meta Front-End Developer", year: "2021" }],
  },
  {
    email: "siddharth.joshi@example.test", fullName: "Siddharth Joshi", phone: "+91 97240 22334", location: "Ahmedabad, India",
    headline: "Frontend Engineer", summary: "Frontend engineer with 3 years of React, Next.js and TypeScript experience.",
    years: 3, skills: ["React", "TypeScript", "JavaScript", "Next.js", "CSS", "HTML", "Playwright"],
    roles: [
      { title: "Frontend Engineer", company: "Craftable", start: "2022-05", end: null, desc: "Shipped React and Next.js features in TypeScript with Playwright tests." },
      { title: "Junior Frontend Developer", company: "AppHive", start: "2021-01", end: "2022-04", desc: "Built responsive HTML and CSS components with JavaScript." },
    ],
    education: { degree: "B.E.", field: "Information Technology", institution: "Ahmedabad University", start: "2017-08", end: "2021-05" },
    certs: [],
  },
  {
    email: "meera.pillai@example.test", fullName: "Meera Pillai", phone: "+91 98950 44556", location: "Bengaluru, India",
    headline: "Senior UI Engineer", summary: "UI engineer with 6 years of React, Next.js and design systems experience.",
    years: 6, skills: ["React", "TypeScript", "Next.js", "Tailwind CSS", "UI/UX", "Figma", "JavaScript", "HTML", "CSS"],
    roles: [
      { title: "Senior UI Engineer", company: "DesignLane", start: "2019-04", end: null, desc: "Led React and Next.js design systems with TypeScript, Tailwind CSS and Figma." },
    ],
    education: { degree: "B.Des", field: "Interaction Design", institution: "National Institute of Design", start: "2015-08", end: "2019-05" },
    certs: [],
  },
  {
    email: "karthik.subramanian@example.test", fullName: "Karthik Subramanian", phone: "+91 98400 99112", location: "Chennai, India",
    headline: "Full Stack Developer", summary: "Full stack developer with 5 years of React, Node.js and TypeScript experience.",
    years: 5, skills: ["React", "JavaScript", "Node.js", "HTML", "CSS", "MongoDB", "Express", "TypeScript"],
    roles: [
      { title: "Full Stack Developer", company: "CodeCraft", start: "2020-03", end: null, desc: "Built React and Node.js applications with TypeScript and MongoDB." },
      { title: "Web Developer", company: "BrightApps", start: "2018-06", end: "2020-02", desc: "Developed Express APIs and HTML/CSS interfaces." },
    ],
    education: { degree: "B.Tech", field: "Information Technology", institution: "Anna University", start: "2014-08", end: "2018-05" },
    certs: [],
  },
  {
    email: "ritika.sharma@example.test", fullName: "Ritika Sharma", phone: "+91 98110 22335", location: "Delhi, India",
    headline: "Data Analyst", summary: "Data analyst with 3.5 years of SQL, Tableau and Python experience.",
    years: 3.5, skills: ["SQL", "PostgreSQL", "Python", "Pandas", "Tableau", "Power BI", "Excel", "Data Analysis", "ETL"],
    roles: [
      { title: "Data Analyst", company: "MetricMinds", start: "2022-02", end: null, desc: "Wrote SQL and Python/Pandas analyses; built Tableau and Power BI dashboards." },
      { title: "Junior Analyst", company: "DataSpring", start: "2020-08", end: "2022-01", desc: "Supported ETL validation and Excel reporting." },
    ],
    education: { degree: "B.Sc", field: "Statistics", institution: "Delhi University", start: "2017-07", end: "2020-05" },
    certs: [{ name: "Google Data Analytics Certificate", year: "2021" }],
  },
  {
    email: "farhan.ali@example.test", fullName: "Farhan Ali", phone: "+91 98930 66771", location: "Bengaluru, India",
    headline: "Analytics Engineer", summary: "Analytics engineer with 5 years of SQL, dbt and BigQuery experience.",
    years: 5, skills: ["SQL", "Python", "Power BI", "Tableau", "BigQuery", "Data Analysis", "ETL", "dbt"],
    roles: [
      { title: "Analytics Engineer", company: "QueryWorks", start: "2021-03", end: null, desc: "Modeled BigQuery warehouses with dbt and SQL; built Power BI reports in Python." },
      { title: "BI Analyst", company: "Insightly", start: "2018-07", end: "2021-02", desc: "Created Tableau dashboards and SQL ETL transformations." },
    ],
    education: { degree: "B.Tech", field: "Computer Science", institution: "Aligarh Muslim University", start: "2014-07", end: "2018-05" },
    certs: [{ name: "Looker Business Analyst", year: "2022" }],
  },
  {
    email: "divya.menon@example.test", fullName: "Divya Menon", phone: "+91 98475 88991", location: "Kochi, India",
    headline: "Senior Data Analyst", summary: "Senior data analyst with 6 years of SQL, Snowflake and Tableau experience.",
    years: 6, skills: ["SQL", "Python", "Snowflake", "Tableau", "Excel", "Data Analysis", "Spark", "Airflow", "BigQuery"],
    roles: [
      { title: "Senior Data Analyst", company: "InsightGrid", start: "2019-06", end: null, desc: "Analyzed Snowflake data with SQL and Python; automated Airflow pipelines and Spark jobs; built Tableau dashboards." },
    ],
    education: { degree: "B.Tech", field: "Computer Science", institution: "Cochin University", start: "2014-08", end: "2018-05" },
    certs: [{ name: "Tableau Desktop Specialist", year: "2021" }],
  },
  {
    email: "aditya.rao@example.test", fullName: "Aditya Rao", phone: "+91 99000 12345", location: "Bengaluru, India",
    headline: "Backend Developer", summary: "Backend developer with 5 years of Python, Django and AWS experience.",
    years: 5, skills: ["Python", "Django", "PostgreSQL", "Docker", "AWS", "CI/CD", "Linux", "Kubernetes"],
    roles: [
      { title: "Backend Developer", company: "StackNova", start: "2020-09", end: null, desc: "Built Django APIs and PostgreSQL schemas; deployed Docker containers on AWS with CI/CD." },
      { title: "Software Engineer", company: "CloudBridge", start: "2018-06", end: "2020-08", desc: "Maintained Linux services and Kubernetes deployments." },
    ],
    education: { degree: "B.E.", field: "Computer Science", institution: "RV College of Engineering", start: "2014-08", end: "2018-05" },
    certs: [{ name: "AWS Cloud Practitioner", year: "2022" }],
  },
];

const JOBS = [
  {
    slug: "senior-python-developer", title: "Senior Python Developer", department: "Engineering",
    description: "We are hiring a Senior Python Developer to design and deliver backend services using Python, FastAPI and PostgreSQL on AWS. You will collaborate with product and platform teams to build reliable APIs and improve performance.",
    responsibilities: ["Design and build FastAPI services in Python", "Model and optimize PostgreSQL schemas and queries", "Deploy and operate services with Docker on AWS", "Review code and mentor engineers"],
    requiredSkills: ["Python", "FastAPI", "PostgreSQL", "AWS"], preferredSkills: ["Docker", "Redis", "Kubernetes"],
    educationRequirements: ["Bachelor's degree in Computer Science or equivalent practical experience"],
    minExperience: 5, maxExperience: 8, location: "Bengaluru, India", employmentType: "full_time", workplaceType: "hybrid",
    salaryMin: 2500000, salaryMax: 3800000, openings: 2, hiringManagerEmail: "manager@acme.test",
  },
  {
    slug: "frontend-react-developer", title: "Frontend React Developer", department: "Engineering",
    description: "We are looking for a Frontend React Developer to build accessible, responsive web applications with React, TypeScript and Next.js. You will partner with designers and backend engineers to ship polished user experiences.",
    responsibilities: ["Build React and Next.js interfaces in TypeScript", "Implement accessible responsive layouts with CSS", "Integrate GraphQL APIs", "Write component and end-to-end tests"],
    requiredSkills: ["React", "TypeScript", "Next.js", "CSS"], preferredSkills: ["GraphQL", "Tailwind CSS", "Playwright"],
    educationRequirements: ["Bachelor's degree or equivalent practical experience"],
    minExperience: 3, maxExperience: 6, location: "Remote, India", employmentType: "full_time", workplaceType: "remote",
    salaryMin: 1800000, salaryMax: 2800000, openings: 1, hiringManagerEmail: "manager2@acme.test",
  },
  {
    slug: "data-analyst", title: "Data Analyst", department: "Data",
    description: "We are hiring a Data Analyst to turn product and business data into clear insights using SQL, Python and visualization tools. You will build dashboards, validate ETL data and present findings to stakeholders.",
    responsibilities: ["Write SQL analyses and validate metrics", "Build Tableau or Power BI dashboards", "Automate recurring reports with Python and Pandas", "Partner with stakeholders on data definitions"],
    requiredSkills: ["SQL", "Data Analysis", "Tableau", "Python"], preferredSkills: ["ETL", "BigQuery", "Excel"],
    educationRequirements: ["Bachelor's degree in Statistics, Computer Science or related field"],
    minExperience: 2, maxExperience: 5, location: "Bengaluru, India", employmentType: "full_time", workplaceType: "hybrid",
    salaryMin: 900000, salaryMax: 1500000, openings: 1, hiringManagerEmail: "manager@acme.test",
  },
  {
    slug: "devops-engineer", title: "DevOps Engineer", department: "Platform",
    description: "We are hiring a DevOps Engineer to operate cloud infrastructure with AWS, Kubernetes and Terraform. You will improve deployment reliability, observability and security practices across engineering teams.",
    responsibilities: ["Manage AWS and Kubernetes infrastructure with Terraform", "Maintain Docker build and deployment pipelines", "Set up monitoring with Prometheus and Grafana", "Improve Linux security and reliability"],
    requiredSkills: ["AWS", "Docker", "Kubernetes", "Terraform", "Linux"], preferredSkills: ["CI/CD", "Prometheus", "Grafana"],
    educationRequirements: ["Bachelor's degree in Engineering or equivalent practical experience"],
    minExperience: 5, maxExperience: 9, location: "Remote, India", employmentType: "full_time", workplaceType: "remote",
    salaryMin: 2200000, salaryMax: 3400000, openings: 1, hiringManagerEmail: "manager2@acme.test",
  },
  {
    slug: "ai-ml-engineer", title: "AI/ML Engineer", department: "AI",
    description: "We are looking for an AI/ML Engineer to build and deploy machine learning models for natural language processing use cases using Python and PyTorch. You will work from experimentation through production monitoring.",
    responsibilities: ["Train and evaluate NLP models with Python and PyTorch", "Build data pipelines with Pandas and Spark", "Deploy models to production with Docker", "Collaborate with product teams on evaluation metrics"],
    requiredSkills: ["Python", "Machine Learning", "PyTorch", "NLP"], preferredSkills: ["TensorFlow", "Deep Learning", "Docker"],
    educationRequirements: ["Master's or Bachelor's degree in Computer Science, AI or related field"],
    minExperience: 3, maxExperience: 6, location: "Hyderabad, India", employmentType: "full_time", workplaceType: "hybrid",
    salaryMin: 2000000, salaryMax: 3200000, openings: 1, hiringManagerEmail: "manager2@acme.test",
  },
] as const;

type StageName = "applied" | "screening" | "interview" | "offer" | "hired" | "rejected" | "withdrawn";

const APPLICATION_SPECS: Array<{ candidate: number; job: string; stage: StageName; daysAgo: number; source: string }> = [
  { candidate: 0, job: "senior-python-developer", stage: "applied", daysAgo: 6, source: "careers_portal" },
  { candidate: 1, job: "senior-python-developer", stage: "screening", daysAgo: 14, source: "careers_portal" },
  { candidate: 2, job: "senior-python-developer", stage: "interview", daysAgo: 21, source: "referral" },
  { candidate: 14, job: "senior-python-developer", stage: "offer", daysAgo: 28, source: "careers_portal" },
  { candidate: 4, job: "senior-python-developer", stage: "hired", daysAgo: 40, source: "linkedin" },
  { candidate: 3, job: "senior-python-developer", stage: "rejected", daysAgo: 18, source: "careers_portal" },
  { candidate: 10, job: "senior-python-developer", stage: "withdrawn", daysAgo: 12, source: "careers_portal" },

  { candidate: 7, job: "frontend-react-developer", stage: "applied", daysAgo: 5, source: "careers_portal" },
  { candidate: 8, job: "frontend-react-developer", stage: "screening", daysAgo: 11, source: "careers_portal" },
  { candidate: 9, job: "frontend-react-developer", stage: "interview", daysAgo: 19, source: "referral" },
  { candidate: 10, job: "frontend-react-developer", stage: "offer", daysAgo: 26, source: "careers_portal" },
  { candidate: 11, job: "frontend-react-developer", stage: "rejected", daysAgo: 15, source: "careers_portal" },

  { candidate: 11, job: "data-analyst", stage: "applied", daysAgo: 4, source: "careers_portal" },
  { candidate: 12, job: "data-analyst", stage: "interview", daysAgo: 17, source: "linkedin" },
  { candidate: 13, job: "data-analyst", stage: "hired", daysAgo: 32, source: "careers_portal" },
  { candidate: 1, job: "data-analyst", stage: "rejected", daysAgo: 22, source: "careers_portal" },

  { candidate: 2, job: "devops-engineer", stage: "applied", daysAgo: 7, source: "careers_portal" },
  { candidate: 14, job: "devops-engineer", stage: "screening", daysAgo: 13, source: "referral" },
  { candidate: 4, job: "devops-engineer", stage: "hired", daysAgo: 36, source: "careers_portal" },
  { candidate: 3, job: "devops-engineer", stage: "withdrawn", daysAgo: 10, source: "careers_portal" },

  { candidate: 3, job: "ai-ml-engineer", stage: "applied", daysAgo: 9, source: "careers_portal" },
  { candidate: 13, job: "ai-ml-engineer", stage: "screening", daysAgo: 15, source: "careers_portal" },
  { candidate: 6, job: "ai-ml-engineer", stage: "interview", daysAgo: 23, source: "referral" },
  { candidate: 5, job: "ai-ml-engineer", stage: "offer", daysAgo: 30, source: "linkedin" },
  { candidate: 12, job: "ai-ml-engineer", stage: "rejected", daysAgo: 19, source: "careers_portal" },
];

const STAGE_SEQUENCE: Record<StageName, StageName[]> = {
  applied: ["applied"],
  screening: ["applied", "screening"],
  interview: ["applied", "screening", "interview"],
  offer: ["applied", "screening", "interview", "offer"],
  hired: ["applied", "screening", "interview", "offer", "hired"],
  rejected: ["applied", "rejected"],
  withdrawn: ["applied", "withdrawn"],
};

const EMAIL_TEMPLATES: Array<{ category: string; name: string; subject: string; body: string }> = [
  {
    category: "application_acknowledgement", name: "Application acknowledgement",
    subject: "Application received — {{job_title}} at {{company_name}}",
    body: "Hello {{first_name}},\n\nThank you for applying for the {{job_title}} role at {{company_name}}. We have received your application and will contact you about next steps.\n\nBest regards,\n{{company_name}} Recruiting",
  },
  {
    category: "interview_invitation", name: "Interview invitation",
    subject: "Interview invitation — {{job_title}} at {{company_name}}",
    body: "Hello {{first_name}},\n\nWe would like to invite you to interview for the {{job_title}} role at {{company_name}}. Our recruiting team will confirm the schedule and meeting details with you.\n\nBest regards,\n{{company_name}} Recruiting",
  },
  {
    category: "follow_up", name: "Follow-up",
    subject: "Following up — {{job_title}} at {{company_name}}",
    body: "Hello {{first_name}},\n\nWe are following up about your application for the {{job_title}} role at {{company_name}}. Please let us know when you are available to continue the conversation.\n\nBest regards,\n{{company_name}} Recruiting",
  },
  {
    category: "status_update", name: "Status update",
    subject: "Update on your application — {{job_title}}",
    body: "Hello {{first_name}},\n\nYour application for the {{job_title}} role at {{company_name}} is continuing through our review process. We will contact you with next steps.\n\nBest regards,\n{{company_name}} Recruiting",
  },
  {
    category: "offer", name: "Offer next steps",
    subject: "Next steps — {{job_title}} at {{company_name}}",
    body: "Hello {{first_name}},\n\nThank you for your interest in the {{job_title}} role at {{company_name}}. We would like to discuss the next stage of the hiring process with you.\n\nBest regards,\n{{company_name}} Recruiting",
  },
  {
    category: "rejection", name: "Application outcome",
    subject: "Update on your application — {{job_title}}",
    body: "Hello {{first_name}},\n\nThank you for applying for the {{job_title}} role at {{company_name}}. After careful review, we have decided not to move forward at this time. We appreciate your interest.\n\nBest regards,\n{{company_name}} Recruiting",
  },
  {
    category: "interview_reminder", name: "Interview reminder",
    subject: "Interview reminder — {{job_title}} at {{company_name}}",
    body: "Hello {{first_name}},\n\nThis is a reminder of your upcoming interview for the {{job_title}} role at {{company_name}}. Please let us know if you have any questions.\n\nBest regards,\n{{company_name}} Recruiting",
  },
];

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const env = process.env;

async function ensureAuthUser(email: string, password: string, name: string): Promise<string> {
  const base = (env.NEON_AUTH_BASE_URL ?? "").replace(/\/$/, "");
  if (!base) throw new Error("NEON_AUTH_BASE_URL is required");
  const signUp = await fetch(`${base}/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: env.APP_URL ?? "http://localhost:3000" },
    body: JSON.stringify({ email, password, name }),
  });
  const signUpJson = (await signUp.json().catch(() => ({}))) as { user?: { id?: string } };
  if (signUp.ok && signUpJson.user?.id) return signUpJson.user.id;

  const signIn = await fetch(`${base}/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: env.APP_URL ?? "http://localhost:3000" },
    body: JSON.stringify({ email, password }),
  });
  const signInJson = (await signIn.json().catch(() => ({}))) as { user?: { id?: string } };
  if (signIn.ok && signInJson.user?.id) return signInJson.user.id;
  throw new Error(
    `Could not create or sign in seeded Neon Auth user ${email}. signUp=${signUp.status} signIn=${signIn.status}. ` +
      `If the account already exists with a different password, update SEED_PASSWORD or use a fresh dev branch.`,
  );
}

async function putSeedObject(key: string, body: Uint8Array, contentType: string): Promise<void> {
  const hasR2 = Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
  const mode = env.STORAGE_DRIVER === "local" ? "local" : env.STORAGE_DRIVER === "r2" ? "r2" : hasR2 ? "r2" : "local";
  if (mode === "r2") {
    const client = new S3Client({
      region: "auto",
      endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: env.R2_ACCESS_KEY_ID!, secretAccessKey: env.R2_SECRET_ACCESS_KEY! },
    });
    await client.send(new PutObjectCommand({ Bucket: env.R2_BUCKET ?? "ats-documents", Key: key, Body: body, ContentType: contentType }));
    return;
  }
  const root = env.STORAGE_LOCAL_DIR ?? path.join(process.cwd(), ".data", "storage");
  const full = path.join(root, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, body);
}

function buildResumeLines(c: SeedCandidate): string[] {
  return [
    c.fullName,
    `${c.location} | Email: ${c.email} | Phone: ${c.phone}`,
    "",
    "SUMMARY",
    c.summary,
    "",
    "SKILLS",
    c.skills.join(", "),
    "",
    "EXPERIENCE",
    ...c.roles.flatMap((r) => [`${r.title} — ${r.company}`, `${r.start} - ${r.end ?? "Present"}`, r.desc, ""]),
    "EDUCATION",
    `${c.education.degree} in ${c.education.field} — ${c.education.institution}`,
    `(${c.education.start} - ${c.education.end})`,
    "",
    ...(c.certs.length > 0 ? ["CERTIFICATIONS", ...c.certs.map((x) => `${x.name} (${x.year})`)] : []),
  ];
}

function buildParsedData(c: SeedCandidate) {
  return {
    full_name: c.fullName,
    email: c.email,
    phone: c.phone,
    location: c.location,
    professional_summary: c.summary,
    total_experience_years: c.years,
    skills: c.skills.map((name) => ({
      name,
      evidence: `Demonstrated in experience: ${c.roles[0]?.desc.slice(0, 120) ?? "listed in resume skills"}`,
      confidence: 0.9,
    })),
    work_experience: c.roles.map((r) => ({
      company: r.company,
      job_title: r.title,
      start_date: r.start,
      end_date: r.end,
      description: r.desc,
    })),
    education: [
      {
        institution: c.education.institution,
        degree: c.education.degree,
        field_of_study: c.education.field,
        start_date: c.education.start,
        end_date: c.education.end,
      },
    ],
    certifications: c.certs.map((x) => ({ name: x.name, issuer: null, year: x.year })),
    projects: [],
    links: [{ label: "LinkedIn", url: `https://linkedin.example.test/in/${c.fullName.toLowerCase().replace(/[^a-z]+/g, "-")}` }],
  };
}

/* -------------------------------------------------------------------------- */
/* Main                                                                        */
/* -------------------------------------------------------------------------- */

async function main() {
  if (env.VERCEL_ENV === "production") {
    throw new Error("Refusing to seed a production environment (VERCEL_ENV=production)");
  }
  const ownerUrl = env.DATABASE_URL_UNPOOLED;
  if (!ownerUrl) throw new Error("DATABASE_URL_UNPOOLED is required for seeding");
  const seedPassword = env.SEED_PASSWORD;
  if (!seedPassword || seedPassword.length < 8) {
    throw new Error("SEED_PASSWORD (8+ chars) is required for seeded dev accounts");
  }

  const pool = new Pool({ connectionString: ownerUrl, max: 2 });
  const db = drizzle(pool, { schema });

  try {
    /* ---------------------------- Auth identities --------------------------- */
    const staffSeeds = [
      { email: "admin@acme.test", fullName: "Aarav Admin", role: "admin" as const },
      { email: "recruiter@acme.test", fullName: "Riya Recruiter", role: "recruiter" as const },
      { email: "recruiter2@acme.test", fullName: "Kabir Recruiter", role: "recruiter" as const },
      { email: "manager@acme.test", fullName: "Meera Manager", role: "hiring_manager" as const },
      { email: "manager2@acme.test", fullName: "Rahul Manager", role: "hiring_manager" as const },
    ];
    const candidateAuthSeeds = [
      { email: "candidate@acme.test", candidateIndex: 0 },
      { email: "candidate2@acme.test", candidateIndex: 7 },
      { email: "candidate3@acme.test", candidateIndex: 3 },
    ];

    const authIds = new Map<string, string>();
    for (const s of staffSeeds) {
      authIds.set(s.email, await ensureAuthUser(s.email, seedPassword, s.fullName));
    }
    for (const s of candidateAuthSeeds) {
      authIds.set(s.email, await ensureAuthUser(s.email, seedPassword, CANDIDATES[s.candidateIndex]!.fullName));
    }

    /* ------------------------------ Organization --------------------------- */
    const orgId = det("org:acme-technologies");
    await db
      .insert(schema.organizations)
      .values({
        id: orgId,
        name: "Acme Technologies",
        slug: "acme-technologies",
        website: "https://acme.example.test",
        industry: "Technology",
        companySize: "51-200",
        timezone: "Asia/Kolkata",
        settings: {
          matchingWeights: DEFAULT_MATCHING_WEIGHTS,
          retentionDays: 365,
          followUp: { invitationHours: 48, recruiterFollowUpHours: 72 },
          approvalPolicy: { sendCandidateEmail: true, scheduleInterview: true, publishJob: true },
          emailSender: { name: "Acme Technologies Recruiting", email: "recruiting@acme.test" },
          seedVersion: SEED_VERSION,
        },
      })
      .onConflictDoUpdate({
        target: schema.organizations.id,
        set: {
          name: "Acme Technologies",
          slug: "acme-technologies",
          website: "https://acme.example.test",
          industry: "Technology",
          companySize: "51-200",
          timezone: "Asia/Kolkata",
          settings: {
            matchingWeights: DEFAULT_MATCHING_WEIGHTS,
            retentionDays: 365,
            followUp: { invitationHours: 48, recruiterFollowUpHours: 72 },
            approvalPolicy: { sendCandidateEmail: true, scheduleInterview: true, publishJob: true },
            emailSender: { name: "Acme Technologies Recruiting", email: "recruiting@acme.test" },
            seedVersion: SEED_VERSION,
          },
          updatedAt: now,
        },
      });

    /* --------------------------------- Users ------------------------------- */
    const userIds = new Map<string, string>();
    for (const s of staffSeeds) {
      const id = det(`user:${s.email}`);
      userIds.set(s.email, id);
      const authUserId = authIds.get(s.email)!;
      await db
        .insert(schema.users)
        .values({
          id,
          organizationId: orgId,
          authUserId,
          email: s.email,
          fullName: s.fullName,
          role: s.role,
          isActive: true,
          lastLoginAt: at(1),
        })
        .onConflictDoUpdate({
          target: schema.users.id,
          set: { authUserId, email: s.email, fullName: s.fullName, role: s.role, isActive: true },
        });
    }
    const adminId = userIds.get("admin@acme.test")!;
    const recruiterId = userIds.get("recruiter@acme.test")!;
    const recruiter2Id = userIds.get("recruiter2@acme.test")!;

    /* ------------------------------- Candidates ---------------------------- */
    const candidateIds: string[] = [];
    const candidateRows: Array<{ id: string; row: typeof schema.candidates.$inferSelect; parsed: ReturnType<typeof buildParsedData> }> = [];
    for (let i = 0; i < CANDIDATES.length; i += 1) {
      const c = CANDIDATES[i]!;
      const id = det(`candidate:${c.email}`);
      candidateIds.push(id);
      const authEntry = candidateAuthSeeds.find((x) => x.candidateIndex === i);
      const authUserId = authEntry ? authIds.get(authEntry.email)! : null;
      const parsed = buildParsedData(c);
      const consentedAt = at(45, -i);
      await db
        .insert(schema.candidates)
        .values({
          id,
          organizationId: orgId,
          authUserId,
          fullName: c.fullName,
          email: c.email,
          phone: c.phone,
          location: c.location,
          headline: c.headline,
          summary: c.summary,
          totalExperienceYears: String(c.years),
          skills: c.skills.map((name) => ({ name, normalized: name.toLowerCase(), evidence: parsed.skills.find((s) => s.name === name)?.evidence, confidence: 0.9 })),
          profileData: { parsed, links: parsed.links },
          consentStatus: true,
          consentVersion: "v1",
          consentedAt,
          createdAt: at(45, -i),
          updatedAt: at(2),
        })
        .onConflictDoUpdate({
          target: schema.candidates.id,
          set: {
            authUserId,
            fullName: c.fullName,
            email: c.email,
            phone: c.phone,
            location: c.location,
            headline: c.headline,
            summary: c.summary,
            totalExperienceYears: String(c.years),
            skills: c.skills.map((name) => ({ name, normalized: name.toLowerCase(), evidence: parsed.skills.find((s) => s.name === name)?.evidence, confidence: 0.9 })),
            profileData: { parsed, links: parsed.links },
            consentStatus: true,
            consentVersion: "v1",
            consentedAt,
            updatedAt: now,
          },
        });
      const [row] = await db.select().from(schema.candidates).where(eq(schema.candidates.id, id)).limit(1);
      candidateRows.push({ id, row: row!, parsed });

      // Resume document + object (uploaded through the storage provider abstraction)
      const lines = buildResumeLines(c);
      const usePdf = i % 3 === 0;
      const bytes = usePdf ? buildSimplePdf(lines) : buildSimpleDocx(lines);
      const ext = usePdf ? "pdf" : "docx";
      const mime = usePdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const docId = det(`resume:${c.email}`);
      const objectKey = `orgs/${orgId}/candidates/${id}/resumes/${docId}.${ext}`;
      await putSeedObject(objectKey, bytes, mime);
      const checksum = crypto.createHash("sha256").update(bytes).digest("hex");
      await db
        .insert(schema.resumeDocuments)
        .values({
          id: docId,
          organizationId: orgId,
          candidateId: id,
          objectKey,
          originalFilename: `${c.fullName.toLowerCase().replace(/\s+/g, "-")}-resume.${ext}`,
          mimeType: mime,
          fileSize: bytes.byteLength,
          checksum,
          parsingStatus: "parsed",
          extractedText: lines.join("\n"),
          parsedData: parsed,
          parserVersion: usePdf ? "unpdf@1.3.0" : "mammoth@1.13.1",
          createdAt: at(44, -i),
          updatedAt: at(44, -i),
        })
        .onConflictDoUpdate({
          target: schema.resumeDocuments.id,
          set: { objectKey, fileSize: bytes.byteLength, checksum, parsingStatus: "parsed", parsedData: parsed },
        });

      await db.delete(schema.candidateExperiences).where(eq(schema.candidateExperiences.candidateId, id));
      await db.insert(schema.candidateExperiences).values(
        c.roles.map((r) => ({
          organizationId: orgId,
          candidateId: id,
          companyName: r.company,
          jobTitle: r.title,
          description: r.desc,
          startDate: r.start,
          endDate: r.end,
          isCurrent: r.end === null,
        })),
      );
      await db.delete(schema.candidateEducation).where(eq(schema.candidateEducation.candidateId, id));
      await db.insert(schema.candidateEducation).values({
        organizationId: orgId,
        candidateId: id,
        institution: c.education.institution,
        degree: c.education.degree,
        fieldOfStudy: c.education.field,
        startDate: c.education.start,
        endDate: c.education.end,
      });
      await db.delete(schema.candidateSkills).where(eq(schema.candidateSkills.candidateId, id));
      await db.insert(schema.candidateSkills).values(
        c.skills.map((name) => ({
          organizationId: orgId,
          candidateId: id,
          skillName: name,
          normalizedSkill: name.toLowerCase(),
          evidence: parsed.skills.find((s) => s.name === name)?.evidence,
          confidence: "0.900",
          sourceDocumentId: docId,
        })),
      );
    }

    /* ---------------------------------- Jobs ------------------------------- */
    const jobIds = new Map<string, string>();
    const jobRows = new Map<string, typeof schema.jobs.$inferSelect>();
    for (let i = 0; i < JOBS.length; i += 1) {
      const j = JOBS[i]!;
      const id = det(`job:${j.slug}`);
      jobIds.set(j.slug, id);
      const hiringManagerId = userIds.get(j.hiringManagerEmail)!;
      const values = {
        id,
        organizationId: orgId,
        title: j.title,
        slug: j.slug,
        department: j.department,
        description: j.description,
        responsibilities: [...j.responsibilities],
        requiredSkills: [...j.requiredSkills],
        preferredSkills: [...j.preferredSkills],
        educationRequirements: [...j.educationRequirements],
        minExperience: String(j.minExperience),
        maxExperience: String(j.maxExperience),
        location: j.location,
        employmentType: j.employmentType,
        workplaceType: j.workplaceType,
        salaryMin: String(j.salaryMin),
        salaryMax: String(j.salaryMax),
        openings: j.openings,
        status: "published" as const,
        hiringManagerId,
        publishedAt: at(30 - i * 2),
        deadline: fromNow(24 * (21 + i * 3)),
        createdBy: recruiterId,
        updatedBy: recruiterId,
        createdAt: at(31 - i * 2),
        updatedAt: at(30 - i * 2),
      };
      await db
        .insert(schema.jobs)
        .values(values)
        .onConflictDoUpdate({
          target: schema.jobs.id,
          set: {
            title: values.title,
            department: values.department,
            description: values.description,
            responsibilities: values.responsibilities,
            requiredSkills: values.requiredSkills,
            preferredSkills: values.preferredSkills,
            educationRequirements: values.educationRequirements,
            minExperience: values.minExperience,
            maxExperience: values.maxExperience,
            location: values.location,
            employmentType: values.employmentType,
            workplaceType: values.workplaceType,
            salaryMin: values.salaryMin,
            salaryMax: values.salaryMax,
            openings: values.openings,
            status: values.status,
            hiringManagerId: values.hiringManagerId,
            publishedAt: values.publishedAt,
            deadline: values.deadline,
            updatedAt: now,
          },
        });
      const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).limit(1);
      jobRows.set(j.slug, row!);
    }

    /* ----------------------------- Applications ---------------------------- */
    const appIds = new Map<string, string>();
    const appKey = (candidateIndex: number, jobSlug: string) => `${candidateIndex}:${jobSlug}`;
    const appDetails: Array<{
      id: string;
      candidateIndex: number;
      jobSlug: string;
      stage: StageName;
      appliedAt: Date;
      source: string;
      status: "active" | "hired" | "rejected" | "withdrawn";
      history: Array<{ stage: StageName; at: Date }>;
    }> = [];

    for (const spec of APPLICATION_SPECS) {
      const cand = candidateRows[spec.candidate]!;
      const job = jobRows.get(spec.job)!;
      const jobSeed = JOBS.find((j) => j.slug === spec.job)!;
      const id = det(`app:${job.id}:${cand.id}`);
      appIds.set(appKey(spec.candidate, spec.job), id);
      const appliedAt = at(spec.daysAgo);
      const seq = STAGE_SEQUENCE[spec.stage];
      const spanMs = now.getTime() - appliedAt.getTime();
      const step = seq.length > 1 ? Math.max(3_600_000, (spanMs * 0.75) / (seq.length - 1)) : 0;
      const history = seq.map((stage, idx) => ({ stage, at: new Date(appliedAt.getTime() + idx * step) }));
      const status = spec.stage === "hired" ? "hired" : spec.stage === "rejected" ? "rejected" : spec.stage === "withdrawn" ? "withdrawn" : "active";
      const resumeId = det(`resume:${cand.row.email}`);
      await db
        .insert(schema.applications)
        .values({
          id,
          organizationId: orgId,
          candidateId: cand.id,
          jobId: job.id,
          currentStage: spec.stage,
          status,
          resumeDocumentId: resumeId,
          source: spec.source,
          appliedAt,
          withdrawnAt: spec.stage === "withdrawn" ? history[history.length - 1]!.at : null,
          createdAt: appliedAt,
          updatedAt: history[history.length - 1]!.at,
        })
        .onConflictDoUpdate({
          target: schema.applications.id,
          set: {
            currentStage: spec.stage,
            status,
            resumeDocumentId: resumeId,
            source: spec.source,
            appliedAt,
            withdrawnAt: spec.stage === "withdrawn" ? history[history.length - 1]!.at : null,
            updatedAt: history[history.length - 1]!.at,
          },
        });

      for (let idx = 0; idx < history.length; idx += 1) {
        const h = history[idx]!;
        const previous = idx > 0 ? history[idx - 1]!.stage : null;
        const changeSource = idx === 0 ? "candidate" : "recruiter";
        await db
          .insert(schema.applicationStageHistory)
          .values({
            id: det(`history:${id}:${idx}`),
            organizationId: orgId,
            applicationId: id,
            previousStage: previous,
            newStage: h.stage,
            reason:
              idx === 0
                ? "Application submitted via careers portal"
                : h.stage === "rejected"
                  ? "Resume evidence did not meet required skill threshold after review"
                  : h.stage === "withdrawn"
                    ? "Candidate withdrew application"
                    : "Moved after recruiter review and interview feedback",
            changedBy: idx === 0 ? null : recruiterId,
            changeSource,
            createdAt: h.at,
          })
          .onConflictDoNothing();
      }

      // Deterministic persisted match
      const match = computeMatch(
        {
          title: jobSeed.title,
          description: jobSeed.description,
          responsibilities: [...jobSeed.responsibilities],
          requiredSkills: [...jobSeed.requiredSkills],
          preferredSkills: [...jobSeed.preferredSkills],
          educationRequirements: [...jobSeed.educationRequirements],
          minExperience: String(jobSeed.minExperience),
          maxExperience: String(jobSeed.maxExperience),
        },
        {
          fullName: cand.row.fullName,
          headline: cand.row.headline,
          summary: cand.row.summary,
          totalExperienceYears: cand.parsed.total_experience_years,
          skills: cand.parsed.skills,
          experiences: cand.parsed.work_experience.map((w) => ({
            companyName: w.company,
            jobTitle: w.job_title,
            description: w.description,
          })),
          parsed: cand.parsed,
        },
        { matchingWeights: DEFAULT_MATCHING_WEIGHTS },
      );
      await db
        .insert(schema.candidateJobMatches)
        .values({
          id: det(`match:${id}`),
          organizationId: orgId,
          candidateId: cand.id,
          jobId: job.id,
          applicationId: id,
          overallScore: match.overallScore.toFixed(2),
          dimensionScores: match.dimensions,
          matchedSkills: match.matchedSkills,
          missingEvidence: match.missingEvidence,
          explanations: {
            summary: match.summary,
            matched_skills: match.matchedSkills,
            missing_evidence: match.missingEvidence,
            evidence: match.explanations,
            limitations: match.limitations,
            dimensions: match.dimensions,
          },
          modelVersion: match.modelVersion,
          embeddingModel: "local-hash-v1",
          generatedAt: new Date(appliedAt.getTime() + 300_000),
          createdAt: new Date(appliedAt.getTime() + 300_000),
        })
        .onConflictDoUpdate({
          target: schema.candidateJobMatches.id,
          set: {
            overallScore: match.overallScore.toFixed(2),
            dimensionScores: match.dimensions,
            matchedSkills: match.matchedSkills,
            missingEvidence: match.missingEvidence,
            explanations: {
              summary: match.summary,
              matched_skills: match.matchedSkills,
              missing_evidence: match.missingEvidence,
              evidence: match.explanations,
              limitations: match.limitations,
              dimensions: match.dimensions,
            },
            generatedAt: new Date(appliedAt.getTime() + 300_000),
          },
        });

      appDetails.push({ id, candidateIndex: spec.candidate, jobSlug: spec.job, stage: spec.stage, appliedAt, source: spec.source, status, history });
    }

    /* ------------------------------- Interviews ---------------------------- */
    type SeedInterview = {
      candidateIndex: number;
      jobSlug: string;
      interviewerEmail: string;
      type: string;
      startOffsetHours: number; // positive future, negative past
      durationMinutes: number;
      status: "scheduled" | "completed";
      feedback?: Array<{ interviewerEmail: string; rating: number; feedback: string; strengths: string[]; concerns: string[] }>;
    };
    const interviewSeeds: SeedInterview[] = [
      {
        candidateIndex: 2, jobSlug: "senior-python-developer", interviewerEmail: "manager@acme.test",
        type: "technical", startOffsetHours: 50, durationMinutes: 60, status: "scheduled",
      },
      {
        candidateIndex: 9, jobSlug: "frontend-react-developer", interviewerEmail: "manager2@acme.test",
        type: "technical", startOffsetHours: 76, durationMinutes: 60, status: "scheduled",
      },
      {
        candidateIndex: 12, jobSlug: "data-analyst", interviewerEmail: "manager@acme.test",
        type: "screening", startOffsetHours: 26, durationMinutes: 45, status: "scheduled",
      },
      {
        candidateIndex: 6, jobSlug: "ai-ml-engineer", interviewerEmail: "manager2@acme.test",
        type: "technical", startOffsetHours: 100, durationMinutes: 60, status: "scheduled",
      },
      {
        candidateIndex: 4, jobSlug: "senior-python-developer", interviewerEmail: "manager@acme.test",
        type: "technical", startOffsetHours: -240, durationMinutes: 60, status: "completed",
        feedback: [{ interviewerEmail: "manager@acme.test", rating: 5, feedback: "Strong Python and AWS depth; explained production trade-offs clearly.", strengths: ["Python depth", "AWS operations", "Clear communication"], concerns: [] }],
      },
      {
        candidateIndex: 13, jobSlug: "data-analyst", interviewerEmail: "manager@acme.test",
        type: "technical", startOffsetHours: -168, durationMinutes: 60, status: "completed",
        feedback: [{ interviewerEmail: "manager@acme.test", rating: 5, feedback: "Excellent SQL and dashboard design examples with measurable outcomes.", strengths: ["SQL", "Tableau", "Stakeholder communication"], concerns: [] }],
      },
      {
        candidateIndex: 10, jobSlug: "frontend-react-developer", interviewerEmail: "manager2@acme.test",
        type: "technical", startOffsetHours: -120, durationMinutes: 60, status: "completed",
        feedback: [
          { interviewerEmail: "manager2@acme.test", rating: 4, feedback: "Solid React and TypeScript skills; component design was clear.", strengths: ["React", "TypeScript"], concerns: ["System design depth"] },
          { interviewerEmail: "recruiter@acme.test", rating: 3, feedback: "Good communication, but testing examples were limited.", strengths: ["Communication"], concerns: ["Testing approach", "System design depth"] },
        ],
      },
    ];

    const interviewIds: string[] = [];
    for (let i = 0; i < interviewSeeds.length; i += 1) {
      const s = interviewSeeds[i]!;
      const appId = appIds.get(appKey(s.candidateIndex, s.jobSlug))!;
      const interviewerId = userIds.get(s.interviewerEmail)!;
      const start = fromNow(s.startOffsetHours);
      const end = new Date(start.getTime() + s.durationMinutes * 60_000);
      const id = det(`interview:${appId}:${i}`);
      interviewIds.push(id);
      const calendarEventId = s.status === "scheduled" ? null : `dev-event-seed-${i}`;
      await db
        .insert(schema.interviews)
        .values({
          id,
          organizationId: orgId,
          applicationId: appId,
          interviewerId,
          interviewType: s.type,
          scheduledStart: start,
          scheduledEnd: end,
          timezone: "Asia/Kolkata",
          meetingUrl: `https://meet.example.test/${id.slice(0, 8)}`,
          calendarEventId,
          status: s.status,
          createdBy: recruiterId,
          createdAt: new Date(start.getTime() - 48 * 3_600_000),
          updatedAt: new Date(start.getTime() - 48 * 3_600_000),
        })
        .onConflictDoUpdate({
          target: schema.interviews.id,
          set: { scheduledStart: start, scheduledEnd: end, status: s.status, interviewerId, calendarEventId },
        });

      // Simple seeded question kit for every interview
      const jobSeed = JOBS.find((j) => j.slug === s.jobSlug)!;
      const questions = jobSeed.requiredSkills.slice(0, 3).flatMap((skill) => [
        {
          question: `Describe a specific project where you used ${skill}. What trade-offs did you make and what was the outcome?`,
          category: "technical" as const,
          what_to_look_for: `Concrete, verifiable hands-on evidence of ${skill}.`,
        },
      ]);
      await db
        .insert(schema.interviewKits)
        .values({
          id: det(`kit:${id}`),
          organizationId: orgId,
          interviewId: id,
          questions: [
            ...questions,
            { question: "Tell us about a time you disagreed with a teammate and how you resolved it.", category: "behavioral", what_to_look_for: "Collaboration and evidence-based reasoning." },
          ],
          evaluationRubric: [
            { area: `${jobSeed.requiredSkills[0]} evidence`, guidance: "Look for specific examples with context, actions and outcomes." },
            { area: "Problem solving", guidance: "Assess structure, trade-offs and validation." },
          ],
          modelVersion: "seed-v1.0",
          generatedBy: recruiterId,
          createdAt: new Date(start.getTime() - 24 * 3_600_000),
        })
        .onConflictDoNothing();

      if (s.feedback) {
        for (let f = 0; f < s.feedback.length; f += 1) {
          const fb = s.feedback[f]!;
          const fbInterviewer = userIds.get(fb.interviewerEmail)!;
          const submittedAt = new Date(end.getTime() + (f + 1) * 3_600_000);
          await db
            .insert(schema.interviewFeedback)
            .values({
              id: det(`feedback:${id}:${f}`),
              organizationId: orgId,
              interviewId: id,
              interviewerId: fbInterviewer,
              rating: fb.rating,
              feedback: fb.feedback,
              strengths: fb.strengths,
              concerns: fb.concerns,
              submittedAt,
              createdAt: submittedAt,
            })
            .onConflictDoNothing();
        }
        const allStrengths = Array.from(new Set(s.feedback.flatMap((f) => f.strengths)));
        const allConcerns = Array.from(new Set(s.feedback.flatMap((f) => f.concerns)));
        const ratings = s.feedback.map((f) => f.rating);
        const spread = Math.max(...ratings) - Math.min(...ratings);
        const conflicting = spread >= 2 ? ["Interviewers gave different ratings; compare the specific evidence together."] : allStrengths.length && allConcerns.length ? ["Both strengths and concerns were recorded; compare specific evidence."] : [];
        await db
          .insert(schema.interviewSummaries)
          .values({
            id: det(`summary:${id}`),
            organizationId: orgId,
            interviewId: id,
            summary: `${s.feedback.length} feedback submission(s) recorded. ${allStrengths.length} strength theme(s) and ${allConcerns.length} concern theme(s). This summary supports human review and does not recommend a hiring decision.`,
            strengths: allStrengths,
            concerns: allConcerns,
            conflictingObservations: conflicting,
            followUpQuestions: allConcerns.slice(0, 4).map((c) => `Can you share a concrete example related to: ${c}?`),
            modelVersion: "feedback-summary-v1.0",
            generatedAt: new Date(end.getTime() + 2 * 3_600_000),
          })
          .onConflictDoNothing();
      }
    }

    /* ---------------------- Templates and communications ------------------- */
    for (const t of EMAIL_TEMPLATES) {
      await db
        .insert(schema.emailTemplates)
        .values({
          id: det(`template:${orgId}:${t.category}`),
          organizationId: orgId,
          name: t.name,
          subject: t.subject,
          body: t.body,
          category: t.category,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: schema.emailTemplates.id,
          set: { name: t.name, subject: t.subject, body: t.body, isActive: true, updatedAt: now },
        });
    }

    for (const app of appDetails) {
      const cand = CANDIDATES[app.candidateIndex]!;
      const jobSeed = JOBS.find((j) => j.slug === app.jobSlug)!;
      const ack = buildDeterministicEmail({
        organizationName: "Acme Technologies",
        candidateName: cand.fullName,
        jobTitle: jobSeed.title,
        purpose: "application_acknowledgement",
      });
      const sentAt = new Date(app.appliedAt.getTime() + 5 * 60_000);
      await db
        .insert(schema.communications)
        .values({
          id: det(`comm:ack:${app.id}`),
          organizationId: orgId,
          candidateId: candidateIds[app.candidateIndex]!,
          applicationId: app.id,
          channel: "email",
          direction: "outbound",
          subject: ack.subject,
          body: ack.body,
          provider: "dev-sink",
          providerMessageId: `dev-sink-seed-${app.id.slice(0, 8)}`,
          status: "sent",
          sentAt,
          createdBy: null,
          createdAt: sentAt,
          updatedAt: sentAt,
        })
        .onConflictDoUpdate({
          target: schema.communications.id,
          set: { subject: ack.subject, body: ack.body, sentAt },
        });

      await db
        .insert(schema.auditLogs)
        .values({
          id: det(`audit:app:${app.id}`),
          organizationId: orgId,
          actorType: "candidate",
          action: "application.submitted",
          entityType: "application",
          entityId: app.id,
          newValues: { candidateId: candidateIds[app.candidateIndex], jobId: jobIds.get(app.jobSlug), source: app.source },
          createdAt: app.appliedAt,
        })
        .onConflictDoNothing();
    }

    /* ------------------ Pending approvals + demo workflows ----------------- */
    const offerAppId = appIds.get(appKey(9, "frontend-react-developer"))!;
    const offerCand = CANDIDATES[9]!;
    const offerJob = JOBS.find((j) => j.slug === "frontend-react-developer")!;
    const offerEmail = buildDeterministicEmail({
      organizationName: "Acme Technologies",
      candidateName: offerCand.fullName,
      jobTitle: offerJob.title,
      purpose: "offer",
    });
    const offerCommId = det(`comm:draft:offer:${offerAppId}`);
    await db
      .insert(schema.communications)
      .values({
        id: offerCommId,
        organizationId: orgId,
        candidateId: candidateIds[9]!,
        applicationId: offerAppId,
        channel: "email",
        direction: "outbound",
        subject: offerEmail.subject,
        body: offerEmail.body,
        status: "draft",
        createdAt: at(1, 2),
        updatedAt: at(1, 2),
      })
      .onConflictDoUpdate({ target: schema.communications.id, set: { subject: offerEmail.subject, body: offerEmail.body, status: "draft" } });

    const offerWorkflowId = det(`wf:offer:${offerAppId}`);
    await db
      .insert(schema.workflows)
      .values({
        id: offerWorkflowId,
        organizationId: orgId,
        workflowType: "stage_change",
        triggerType: "application.stage_changed",
        status: "waiting_approval",
        inputPayload: { applicationId: offerAppId },
        outputPayload: {},
        currentStep: "awaiting_approval",
        retryCount: 0,
        startedAt: at(1, 2),
        createdAt: at(1, 2),
        updatedAt: at(1, 2),
      })
      .onConflictDoUpdate({
        target: schema.workflows.id,
        set: { status: "waiting_approval", currentStep: "awaiting_approval", startedAt: at(1, 2), updatedAt: at(1, 2) },
      });
    await db
      .insert(schema.workflowSteps)
      .values({
        id: det(`wfstep:offer:${offerAppId}:1`),
        organizationId: orgId,
        workflowId: offerWorkflowId,
        stepName: "prepare_stage_change_email",
        agentName: "candidate_communication",
        status: "completed",
        inputPayload: { applicationId: offerAppId },
        outputPayload: { summary: "Offer email drafted and approval requested" },
        startedAt: at(1, 2),
        completedAt: at(1, 1),
        createdAt: at(1, 2),
      })
      .onConflictDoNothing();

    const offerPayload = {
      communicationId: offerCommId,
      applicationId: offerAppId,
      to: offerCand.email,
      subject: offerEmail.subject,
      body: offerEmail.body,
    };
    await db
      .insert(schema.approvalRequests)
      .values({
        id: det(`approval:offer:${offerAppId}`),
        organizationId: orgId,
        workflowId: offerWorkflowId,
        actionType: "SEND_EMAIL",
        actionPayload: offerPayload,
        payloadHash: payloadHash(offerPayload),
        status: "pending",
        requestedBy: null,
        expiresAt: fromNow(70),
        createdAt: at(1, 2),
        updatedAt: at(1, 2),
      })
      .onConflictDoUpdate({
        target: schema.approvalRequests.id,
        set: {
          actionPayload: offerPayload,
          payloadHash: payloadHash(offerPayload),
          status: "pending",
          approvedBy: null,
          approvedAt: null,
          executedAt: null,
          executionResult: null,
          expiresAt: fromNow(70),
          updatedAt: at(1, 2),
        },
      });

    const rohanAppId = appIds.get(appKey(1, "senior-python-developer"))!;
    const stagePayload = {
      applicationId: rohanAppId,
      newStage: "interview",
      reason: "Screening summary shows supporting evidence for Python, FastAPI and PostgreSQL.",
    };
    await db
      .insert(schema.approvalRequests)
      .values({
        id: det(`approval:stage:${rohanAppId}`),
        organizationId: orgId,
        workflowId: null,
        actionType: "CHANGE_APPLICATION_STAGE",
        actionPayload: stagePayload,
        payloadHash: payloadHash(stagePayload),
        status: "pending",
        requestedBy: null,
        expiresAt: fromNow(70),
        createdAt: at(0, 6),
        updatedAt: at(0, 6),
      })
      .onConflictDoUpdate({
        target: schema.approvalRequests.id,
        set: {
          actionPayload: stagePayload,
          payloadHash: payloadHash(stagePayload),
          status: "pending",
          approvedBy: null,
          approvedAt: null,
          executedAt: null,
          executionResult: null,
          expiresAt: fromNow(70),
          updatedAt: at(0, 6),
        },
      });

    const intakeWorkflowId = det(`wf:intake:${appIds.get(appKey(0, "senior-python-developer"))!}`);
    await db
      .insert(schema.workflows)
      .values({
        id: intakeWorkflowId,
        organizationId: orgId,
        workflowType: "application_intake",
        triggerType: "application.submitted",
        status: "completed",
        inputPayload: { applicationId: appIds.get(appKey(0, "senior-python-developer"))! },
        outputPayload: { resumeStatus: "parsed", notified: 3 },
        currentStep: "completed",
        retryCount: 0,
        startedAt: at(6),
        completedAt: at(6, -0.1),
        createdAt: at(6),
        updatedAt: at(6),
      })
      .onConflictDoUpdate({
        target: schema.workflows.id,
        set: { status: "completed", currentStep: "completed", startedAt: at(6), completedAt: at(6, -0.1), updatedAt: at(6) },
      });
    const intakeSteps = [
      { name: "load_application", offset: 0.0 },
      { name: "send_acknowledgement", offset: 0.01 },
      { name: "parse_resume", offset: 0.02 },
      { name: "generate_match", offset: 0.03 },
      { name: "generate_screening", offset: 0.04 },
      { name: "notify_recruiter", offset: 0.05 },
    ];
    for (const s of intakeSteps) {
      await db
        .insert(schema.workflowSteps)
        .values({
          id: det(`wfstep:intake:${intakeWorkflowId}:${s.name}`),
          organizationId: orgId,
          workflowId: intakeWorkflowId,
          stepName: s.name,
          status: "completed",
          inputPayload: { applicationId: appIds.get(appKey(0, "senior-python-developer"))! },
          outputPayload: { summary: "Completed" },
          startedAt: at(6, -s.offset),
          completedAt: at(6, -(s.offset + 0.005)),
          createdAt: at(6, -s.offset),
        })
        .onConflictDoNothing();
    }

    const failedWorkflowId = det(`wf:failed:resume:${orgId}`);
    await db
      .insert(schema.workflows)
      .values({
        id: failedWorkflowId,
        organizationId: orgId,
        workflowType: "resume_processing",
        triggerType: "resume.uploaded",
        status: "failed",
        inputPayload: { documentId: det("resume:rohan.mehta@example.test") },
        outputPayload: {},
        currentStep: "parse_resume",
        retryCount: 2,
        errorMessage: "Simulated transient parser timeout (safe to retry from Automations)",
        startedAt: at(2, 4),
        completedAt: at(2, 3),
        createdAt: at(2, 4),
        updatedAt: at(2, 3),
      })
      .onConflictDoNothing();

    await db
      .insert(schema.agentExecutions)
      .values([
        {
          id: det(`agent:resume:ananya`),
          organizationId: orgId,
          agentName: "resume_parsing",
          workflowId: intakeWorkflowId,
          inputSummary: `Parse resume document ${det("resume:candidate@acme.test")}`,
          outputSummary: "Extracted 7 skills, 2 roles (heuristic-fallback)",
          status: "completed",
          modelName: "heuristic-fallback",
          latencyMs: 420,
          startedAt: at(6),
          completedAt: at(6, -0.005),
        },
        {
          id: det(`agent:matching:ananya`),
          organizationId: orgId,
          agentName: "candidate_matching",
          workflowId: intakeWorkflowId,
          inputSummary: `Match application ${appIds.get(appKey(0, "senior-python-developer"))!}`,
          outputSummary: "Score computed (matching-v1.0)",
          status: "completed",
          modelName: "matching-v1.0",
          latencyMs: 35,
          startedAt: at(6, -0.01),
          completedAt: at(6, -0.012),
        },
        {
          id: det(`agent:screening:ananya`),
          organizationId: orgId,
          agentName: "candidate_screening",
          workflowId: intakeWorkflowId,
          inputSummary: `Screen application ${appIds.get(appKey(0, "senior-python-developer"))!}`,
          outputSummary: "Screening summary generated",
          status: "completed",
          modelName: "screening-v1.0",
          latencyMs: 60,
          startedAt: at(6, -0.02),
          completedAt: at(6, -0.022),
        },
      ])
      .onConflictDoNothing();

    /* ------------------------ Notifications and audit ---------------------- */
    const notifSeeds: Array<{ user: string; title: string; message: string; type: string; read: boolean; entityType?: string; entityId?: string }> = [
      { user: "admin@acme.test", title: "Pending approval: Offer next steps email", message: "A candidate email draft for Meera Pillai is waiting for approval.", type: "approval", read: false, entityType: "approval_request", entityId: det(`approval:offer:${offerAppId}`) },
      { user: "admin@acme.test", title: "Pending approval: Stage change for Rohan Mehta", message: "AI-recommended transition from Screening to Interview is awaiting review.", type: "approval", read: false, entityType: "approval_request", entityId: det(`approval:stage:${rohanAppId}`) },
      { user: "recruiter@acme.test", title: "New application: Ananya Rao", message: "Ananya Rao applied for Senior Python Developer.", type: "new_application", read: false, entityType: "application", entityId: appIds.get(appKey(0, "senior-python-developer")) },
      { user: "recruiter@acme.test", title: "Interview feedback ready: Karthik Subramanian", message: "Interview feedback was summarized for the Frontend React Developer role.", type: "interview_feedback", read: false, entityType: "interview", entityId: interviewIds[6] },
      { user: "manager@acme.test", title: "Upcoming interview: Priya Nair", message: "Technical interview for Senior Python Developer is scheduled within 3 days.", type: "interview_reminder", read: false, entityType: "interview", entityId: interviewIds[0] },
      { user: "manager2@acme.test", title: "Upcoming interview: Meera Pillai", message: "Technical interview for Frontend React Developer is scheduled soon.", type: "interview_reminder", read: false, entityType: "interview", entityId: interviewIds[1] },
      { user: "recruiter2@acme.test", title: "Pending approvals awaiting review", message: "2 approval requests need review in the Approval Center.", type: "approval", read: true },
    ];
    for (let i = 0; i < notifSeeds.length; i += 1) {
      const n = notifSeeds[i]!;
      await db
        .insert(schema.notifications)
        .values({
          id: det(`notif:${n.user}:${i}`),
          organizationId: orgId,
          userId: userIds.get(n.user)!,
          title: n.title,
          message: n.message,
          notificationType: n.type,
          isRead: n.read,
          relatedEntityType: n.entityType ?? null,
          relatedEntityId: n.entityId ?? null,
          createdAt: at(0, i + 1),
        })
        .onConflictDoNothing();
    }

    const auditSeeds: Array<{ key: string; userId: string | null; action: string; entityType: string; entityId: string | null; at: Date }> = [
      { key: "org-created", userId: adminId, action: "organization.created", entityType: "organization", entityId: orgId, at: at(60) },
      ...JOBS.map((j, idx) => ({ key: `job-published:${j.slug}`, userId: recruiterId, action: "job.published", entityType: "job", entityId: jobIds.get(j.slug)!, at: at(30 - idx * 2) })),
      ...interviewSeeds.map((s, idx) => ({
        key: `interview-scheduled:${idx}`,
        userId: recruiterId,
        action: "interview.scheduled",
        entityType: "interview",
        entityId: interviewIds[idx]!,
        at: new Date(fromNow(s.startOffsetHours).getTime() - 48 * 3_600_000),
      })),
      { key: "approval-offer", userId: null, action: "approval.requested", entityType: "approval_request", entityId: det(`approval:offer:${offerAppId}`), at: at(1, 2) },
      { key: "approval-stage", userId: null, action: "approval.requested", entityType: "approval_request", entityId: det(`approval:stage:${rohanAppId}`), at: at(0, 6) },
      { key: "smtp-note", userId: adminId, action: "integration.smtp_configured", entityType: "integration", entityId: null, at: at(5) },
    ];
    for (const a of auditSeeds) {
      await db
        .insert(schema.auditLogs)
        .values({
          id: det(`audit:${a.key}`),
          organizationId: orgId,
          userId: a.userId,
          actorType: a.userId ? "user" : "agent",
          action: a.action,
          entityType: a.entityType,
          entityId: a.entityId,
          createdAt: a.at,
        })
        .onConflictDoNothing();
    }

    const counts = await db.execute(sql`
      select
        (select count(*)::int from users) as users,
        (select count(*)::int from candidates) as candidates,
        (select count(*)::int from jobs) as jobs,
        (select count(*)::int from applications) as applications,
        (select count(*)::int from candidate_job_matches) as matches,
        (select count(*)::int from interviews) as interviews,
        (select count(*)::int from approval_requests where status = 'pending') as pending_approvals
    `);

    console.log("Seed complete (idempotent):");
    console.log(JSON.stringify(counts.rows[0] ?? {}, null, 2));
    console.log("Development accounts (password from SEED_PASSWORD):");
    for (const email of ["admin@acme.test", "recruiter@acme.test", "manager@acme.test", "candidate@acme.test", "candidate2@acme.test", "candidate3@acme.test"]) {
      console.log(`  - ${email}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

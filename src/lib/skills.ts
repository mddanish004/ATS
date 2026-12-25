export const KNOWN_SKILLS = [
  "Python", "JavaScript", "TypeScript", "React", "Next.js", "Node.js", "Express", "FastAPI",
  "Django", "Flask", "SQL", "PostgreSQL", "MySQL", "MongoDB", "Redis", "Docker", "Kubernetes",
  "AWS", "Azure", "GCP", "Git", "CI/CD", "Jenkins", "Terraform", "Ansible", "Linux", "Java",
  "Spring Boot", "C#", ".NET", "Go", "Rust", "C++", "HTML", "CSS", "Tailwind CSS", "GraphQL",
  "REST APIs", "Microservices", "Kafka", "RabbitMQ", "Airflow", "Spark", "Hadoop", "Pandas",
  "NumPy", "scikit-learn", "TensorFlow", "PyTorch", "Machine Learning", "Deep Learning", "NLP",
  "Computer Vision", "Data Analysis", "Tableau", "Power BI", "Excel", "ETL", "dbt", "Snowflake",
  "BigQuery", "Redshift", "Product Management", "Agile", "Scrum", "Jira", "Figma", "UI/UX",
  "Selenium", "Playwright", "Cypress", "Jest", "Vitest", "pytest", "Prometheus", "Grafana",
  "Datadog", "GitLab", "GitHub Actions", "Serverless", "Vercel", "PySpark", "Databricks",
] as const;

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
  springboot: "spring boot",
  "spring boot": "spring boot",
  tailwind: "tailwind css",
  "tailwind css": "tailwind css",
  "github actions": "github actions",
};

export function normalizeSkill(raw: string): string {
  const base = raw.toLowerCase().trim().replace(/\s+/g, " ");
  return SKILL_ALIASES[base] ?? base;
}

export function containsSkill(haystackLower: string, skillNorm: string): boolean {
  const escaped = skillNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^a-z0-9+#])${escaped}([^a-z0-9+#]|$)`, "i");
  return re.test(haystackLower);
}

export function extractSkillMentions(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const skill of KNOWN_SKILLS) {
    if (containsSkill(text.toLowerCase(), normalizeSkill(skill))) {
      const norm = normalizeSkill(skill);
      if (!seen.has(norm)) {
        seen.add(norm);
        found.push(skill);
      }
    }
  }
  return found;
}

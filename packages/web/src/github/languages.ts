/** The names of the languages a person may follow, which read the same in both languages (docs/notes/web.md). */
import type { GithubLanguage } from "@hearth/shared";

export const LANGUAGE_NAMES: Readonly<Record<GithubLanguage, string>> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  go: "Go",
  rust: "Rust",
  java: "Java",
  cpp: "C++",
  csharp: "C#",
  swift: "Swift",
  kotlin: "Kotlin",
};

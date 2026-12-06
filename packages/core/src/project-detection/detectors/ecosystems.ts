import type { DetectedItem, DetectionContext, ProjectDetector } from "../types.js";

/**
 * More languages and build tools, so projects outside Node and Python are recognised too.
 *
 * Evidence rules, as in the other detectors: a manifest that belongs to one language is strong
 * evidence (high). Source files alone are weaker (medium), because a stray file does not make
 * a project. Nothing here is guessed from a name alone.
 */
interface Ecosystem {
  /** Lowercase slug, the same form rules use in their `languages` list. */
  language: string;
  /** Source files. A match alone means the language is present, with medium confidence. */
  sources: RegExp;
  /** Manifests that identify this language on their own (high confidence). */
  manifests?: readonly RegExp[];
  /** Skip the source-file fallback when this root file exists (another detector reports it). */
  unlessFile?: string;
}

const COMPOSER = /(^|\/)composer\.json$/;
const GEMFILE = /(^|\/)Gemfile$/;
const POM = /(^|\/)pom\.xml$/;
const GRADLE = /(^|\/)build\.gradle(\.kts)?$/;
const CSPROJ = /\.(cs|fs|vb)proj$/i;
const PUBSPEC = /(^|\/)pubspec\.yaml$/;

const ECOSYSTEMS: readonly Ecosystem[] = [
  { language: "java", sources: /\.java$/i },
  { language: "kotlin", sources: /\.kt$/i },
  { language: "scala", sources: /\.scala$/i, manifests: [/(^|\/)build\.sbt$/] },
  { language: "csharp", sources: /\.cs$/i, manifests: [/\.csproj$/i, /\.sln$/i] },
  { language: "php", sources: /\.php$/i, manifests: [COMPOSER] },
  { language: "ruby", sources: /\.rb$/i, manifests: [GEMFILE] },
  { language: "swift", sources: /\.swift$/i, manifests: [/(^|\/)Package\.swift$/] },
  { language: "dart", sources: /\.dart$/i, manifests: [PUBSPEC] },
  { language: "elixir", sources: /\.exs?$/i, manifests: [/(^|\/)mix\.exs$/] },
  { language: "cpp", sources: /\.(cpp|cc|cxx|hpp)$/i },
  { language: "c", sources: /\.c$/i },
  // Go and Rust are reported from their manifests by another detector. These only cover
  // projects that have source files but no manifest at the root.
  { language: "go", sources: /\.go$/i, unlessFile: "go.mod" },
  { language: "rust", sources: /\.rs$/i, unlessFile: "Cargo.toml" },
];

const BUILD_TOOLS: [RegExp, string][] = [
  [POM, "maven"],
  [GRADLE, "gradle"],
  [CSPROJ, "nuget"],
  [COMPOSER, "composer"],
  [GEMFILE, "bundler"],
  [/(^|\/)Package\.swift$/, "swiftpm"],
  [PUBSPEC, "pub"],
  [/(^|\/)mix\.exs$/, "mix"],
  [/(^|\/)build\.sbt$/, "sbt"],
  [/(^|\/)CMakeLists\.txt$/, "cmake"],
];

/** A framework counts when one of its manifest files names it (medium: a dependency is not proof). */
const FRAMEWORKS: { name: string; files: RegExp; test: RegExp }[] = [
  { name: "spring-boot", files: /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/, test: /spring-boot/i },
  { name: "laravel", files: COMPOSER, test: /"laravel\/framework"/ },
  { name: "symfony", files: COMPOSER, test: /"symfony\/(framework-bundle|symfony)"/ },
  { name: "rails", files: GEMFILE, test: /^\s*gem\s+['"]rails['"]/m },
  { name: "flutter", files: PUBSPEC, test: /^\s*sdk:\s*flutter\s*$/m },
  { name: "asp.net", files: CSPROJ, test: /Microsoft\.NET\.Sdk\.Web/ },
];

const MAX_EVIDENCE = 3;
const MAX_FILES_READ = 5;

function item(
  name: string,
  confidence: DetectedItem["confidence"],
  files: string[],
  detail: string,
) {
  const evidence = files.slice(0, MAX_EVIDENCE).map((file) => ({ file, detail }));
  return { name, confidence, evidence } satisfies DetectedItem;
}

async function detectFrameworks(ctx: DetectionContext): Promise<DetectedItem[]> {
  const found: DetectedItem[] = [];
  for (const fw of FRAMEWORKS) {
    for (const file of ctx.match(fw.files).slice(0, MAX_FILES_READ)) {
      const text = await ctx.readText(file);
      if (text !== undefined && fw.test.test(text)) {
        found.push(item(fw.name, "medium", [file], `dependency '${fw.name}'`));
        break;
      }
    }
  }
  return found;
}

export const ecosystemDetector: ProjectDetector = {
  name: "ecosystems",
  async detect(ctx) {
    const languages: DetectedItem[] = [];
    for (const eco of ECOSYSTEMS) {
      if (eco.unlessFile && ctx.has(eco.unlessFile)) continue;
      const manifests = (eco.manifests ?? []).flatMap((re) => ctx.match(re));
      if (manifests.length > 0) {
        languages.push(item(eco.language, "high", manifests, "manifest exists"));
        continue;
      }
      const sources = ctx.match(eco.sources);
      if (sources.length > 0) {
        languages.push(item(eco.language, "medium", sources, "source file (no manifest)"));
      }
    }

    const packageManagers: DetectedItem[] = [];
    for (const [pattern, name] of BUILD_TOOLS) {
      const files = ctx.match(pattern);
      if (files.length > 0) packageManagers.push(item(name, "high", files, "build file exists"));
    }

    const uncertainties: string[] = [];
    const jvmBuild = packageManagers.some((p) => p.name === "maven" || p.name === "gradle");
    const jvmLanguage = languages.some((l) => ["java", "kotlin", "scala"].includes(l.name));
    if (jvmBuild && !jvmLanguage) {
      uncertainties.push(
        "A Maven or Gradle build file was found without Java, Kotlin or Scala source files, so the JVM language is not known.",
      );
    }

    return { languages, packageManagers, frameworks: await detectFrameworks(ctx), uncertainties };
  },
};

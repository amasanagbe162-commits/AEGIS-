import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectProject } from "../src/index.js";

const names = (items: { name: string }[]) => items.map((i) => i.name);

describe("detection of more languages", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "aegis-eco-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const put = async (rel: string, text = "") => {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  };

  it("detects a Spring Boot project from its Maven file and Java sources", async () => {
    await put(
      "pom.xml",
      "<project><parent><artifactId>spring-boot-starter-parent</artifactId></parent></project>",
    );
    await put("src/main/java/app/App.java", "class App {}");
    const p = await detectProject(dir);
    expect(names(p.languages)).toEqual(["java"]);
    expect(p.languages[0]?.confidence).toBe("medium");
    expect(names(p.packageManagers)).toEqual(["maven"]);
    expect(p.frameworks.find((f) => f.name === "spring-boot")?.confidence).toBe("medium");
    expect(p.uncertainties.join(" ")).not.toContain("JVM language");
  });

  it("does not guess the JVM language from a build file alone", async () => {
    await put("build.gradle.kts", "plugins { }");
    const p = await detectProject(dir);
    expect(names(p.languages)).toEqual([]);
    expect(names(p.packageManagers)).toEqual(["gradle"]);
    expect(p.uncertainties.join(" ")).toContain("JVM language is not known");
  });

  it("detects Kotlin without mistaking Gradle scripts for Kotlin sources", async () => {
    await put("build.gradle.kts", "plugins { }");
    await put("app/src/Main.kt", "fun main() {}");
    expect(names((await detectProject(dir)).languages)).toEqual(["kotlin"]);
  });

  it("detects C# and ASP.NET from project files", async () => {
    await put("Api/Api.csproj", '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>');
    const p = await detectProject(dir);
    expect(names(p.languages)).toEqual(["csharp"]);
    expect(p.languages[0]?.confidence).toBe("high");
    expect(names(p.packageManagers)).toEqual(["nuget"]);
    expect(names(p.frameworks)).toEqual(["asp.net"]);
  });

  it("detects PHP with Laravel and Ruby with Rails from their manifests", async () => {
    await put("composer.json", '{"require":{"laravel/framework":"^11.0"}}');
    await put("web/Gemfile", "source 'https://rubygems.org'\ngem 'rails', '~> 7.1'\n");
    const p = await detectProject(dir);
    expect(names(p.languages)).toEqual(["php", "ruby"]);
    expect(names(p.frameworks).sort()).toEqual(["laravel", "rails"]);
    expect(names(p.packageManagers).sort()).toEqual(["bundler", "composer"]);
  });

  it("detects Dart with Flutter, Swift, Elixir and Scala from manifests", async () => {
    await put("pubspec.yaml", "dependencies:\n  flutter:\n    sdk: flutter\n");
    await put("Package.swift", "// swift-tools-version:5.9");
    await put("mix.exs", "defmodule Mix do end");
    await put("build.sbt", 'name := "x"');
    const p = await detectProject(dir);
    expect(names(p.languages)).toEqual(["dart", "elixir", "scala", "swift"]);
    expect(names(p.frameworks)).toEqual(["flutter"]);
    expect(p.languages.every((l) => l.confidence === "high")).toBe(true);
  });

  it("reports source-only C, C++, Go and Rust projects with medium confidence", async () => {
    await put("native/a.c", "int main(){}");
    await put("native/b.cpp", "int main(){}");
    await put("svc/main.go", "package main");
    await put("lib/lib.rs", "fn main() {}");
    const p = await detectProject(dir);
    expect(names(p.languages)).toEqual(["c", "cpp", "go", "rust"]);
    expect(p.languages.every((l) => l.confidence === "medium")).toBe(true);
  });

  it("does not add a second kind of evidence for Go and Rust when their manifests exist", async () => {
    await put("go.mod", "module x");
    await put("main.go", "package main");
    await put("Cargo.toml", "[package]");
    await put("src/lib.rs", "");
    const p = await detectProject(dir);
    expect(names(p.languages)).toEqual(["go", "rust"]);
    for (const l of p.languages)
      expect(l.evidence.map((e) => e.detail)).toEqual(["manifest exists"]);
  });

  it("does not put absolute paths into evidence or read outside the project", async () => {
    await put("composer.json", '{"require":{"symfony/framework-bundle":"^7"}}');
    const p = await detectProject(dir);
    expect(names(p.frameworks)).toEqual(["symfony"]);
    expect(JSON.stringify([p.languages, p.frameworks, p.packageManagers])).not.toContain(dir);
  });
});

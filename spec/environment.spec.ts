import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxProvider } from "@earendil-works/pi-ai";
import { buildEnvironment, loadShared } from "../src/environment.ts";

describe("environment", () => {
	let root: string;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "pi-delegate-env-"));
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	test("loadShared loads the model runtime for the given home", async () => {
		const shared = await loadShared({ cwd: root, agentDir: root });

		expect(shared.cwd).toBe(root);
		expect(shared.agentDir).toBe(root);
		expect(shared.modelRuntime.getModels()).toBeArray();
	});

	test("buildEnvironment opens child sessions under the session dir, linked to the parent", async () => {
		const shared = await loadShared({ cwd: root, agentDir: root });
		const environment = await buildEnvironment(shared, {
			model: fauxProvider().getModel(),
			thinkingLevel: "medium",
			parentSessionFile: "/elsewhere/parent.jsonl",
			sessionDir: join(root, "sessions"),
		});

		const session = environment.openSession();
		session.appendSessionInfo("sub: probe");

		expect(session.getHeader()?.parentSession).toBe("/elsewhere/parent.jsonl");
		expect(session.getSessionFile()).toStartWith(join(root, "sessions"));
		expect(environment.cwd).toBe(root);
		expect(environment.thinkingLevel).toBe("medium");
		expect(environment.resourceLoader.getExtensions().extensions).toEqual([]);
	});

	test("buildEnvironment isolates resourceLoader and settingsManager per child while sharing modelRuntime", async () => {
		const shared = await loadShared({ cwd: root, agentDir: root });
		const placement = {
			model: fauxProvider().getModel(),
			thinkingLevel: undefined,
			parentSessionFile: "/elsewhere/parent.jsonl",
			sessionDir: join(root, "sessions"),
		};

		const first = await buildEnvironment(shared, placement);
		const second = await buildEnvironment(shared, placement);

		expect(first.modelRuntime).toBe(second.modelRuntime);
		expect(first.resourceLoader).not.toBe(second.resourceLoader);
		expect(first.settingsManager).not.toBe(second.settingsManager);
	});
});

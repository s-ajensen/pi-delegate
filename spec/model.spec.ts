import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { chooseModel, chooseRevivedModel, readDefaults, readSavedModelPattern } from "../src/model.ts";
import { makeChildWorld, type ChildWorld } from "./helpers/child-world.ts";

const base = { id: "e1", parentId: null, timestamp: "2026-01-01T00:00:00.000Z" };
const modelChange = (provider: string, modelId: string): SessionEntry => ({ ...base, type: "model_change", provider, modelId });
const thinkingChange = (thinkingLevel: string): SessionEntry => ({ ...base, type: "thinking_level_change", thinkingLevel });
const sessionInfo = (name: string): SessionEntry => ({ ...base, type: "session_info", name });

describe("readDefaults", () => {
	let root: string;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "pi-delegate-defaults-"));
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	test("is empty when the agent dir has no delegate.json", () => {
		expect(readDefaults(root)).toEqual({});
	});

	test("reads the configured model pattern", () => {
		writeFileSync(join(root, "delegate.json"), JSON.stringify({ model: "faux/faux-1:high" }));
		expect(readDefaults(root)).toEqual({ model: "faux/faux-1:high" });
	});

	test("rejects a malformed file plainly", () => {
		writeFileSync(join(root, "delegate.json"), "{not json");
		expect(() => readDefaults(root)).toThrow(/delegate\.json/);
	});
});

describe("chooseModel", () => {
	let world: ChildWorld;
	const parent = { model: { provider: "parent", id: "parent-model" } as Model<string>, thinkingLevel: "low" as const };
	beforeEach(async () => {
		world = await makeChildWorld();
	});
	afterEach(() => world.dispose());

	test("errors on a pattern that matches no model", async () => {
		expect(chooseModel("nope/none", parent, world.environment.modelRuntime)).rejects.toThrow(/not found/);
	});

	test("falls back to the parent's model and thinking level when no pattern is set", async () => {
		expect(await chooseModel(undefined, parent, world.environment.modelRuntime)).toEqual(parent);
	});

	test("resolves a pattern and leaves thinking to pi's defaults when the pattern omits it", async () => {
		const choice = await chooseModel("faux-1", parent, world.environment.modelRuntime);

		expect(choice.model.id).toBe("faux-1");
		expect(choice.thinkingLevel).toBeUndefined();
	});

	test("takes the thinking level from the pattern", async () => {
		const choice = await chooseModel("faux/faux-1:high", parent, world.environment.modelRuntime);

		expect(choice.model.id).toBe("faux-1");
		expect(choice.thinkingLevel).toBe("high");
	});
});

describe("chooseModel with an authenticated provider", () => {
	let world: ChildWorld;
	const parent = { model: { provider: "parent", id: "parent-model" } as Model<string>, thinkingLevel: undefined };
	beforeEach(async () => {
		world = await makeChildWorld({ faux: { models: [{ id: "claude-opus-5", reasoning: true }] } });
		await world.environment.modelRuntime.setRuntimeApiKey("faux", "test-key");
	});
	afterEach(() => world.dispose());

	test("a short name that pi's catalogue also matches picks the provider you can actually use", async () => {
		const choice = await chooseModel("opus-5", parent, world.environment.modelRuntime);

		expect(choice.model.provider).toBe("faux");
		expect(choice.model.id).toBe("claude-opus-5");
	});

	test("keeps the thinking suffix on that path", async () => {
		const choice = await chooseModel("opus-5:high", parent, world.environment.modelRuntime);

		expect(choice.model.provider).toBe("faux");
		expect(choice.thinkingLevel).toBe("high");
	});
});

describe("readSavedModelPattern", () => {
	test("returns undefined when the branch has no entries", () => {
		expect(readSavedModelPattern([])).toBeUndefined();
	});

	test("returns undefined when no model_change entry was recorded", () => {
		expect(readSavedModelPattern([sessionInfo("sub: finder"), thinkingChange("high")])).toBeUndefined();
	});

	test("returns undefined when the latest model_change has an empty provider or modelId", () => {
		expect(readSavedModelPattern([modelChange("", "faux-1")])).toBeUndefined();
		expect(readSavedModelPattern([modelChange("faux", "")])).toBeUndefined();
	});

	test("omits the thinking suffix when the latest thinking_level_change is invalid", () => {
		expect(readSavedModelPattern([modelChange("faux", "faux-1"), thinkingChange("high"), thinkingChange("bogus")])).toBe(
			"faux/faux-1",
		);
	});

	test("returns provider/modelId when no thinking_level_change was recorded", () => {
		expect(readSavedModelPattern([modelChange("faux", "faux-1")])).toBe("faux/faux-1");
	});

	test("appends the thinking level when a valid thinking_level_change was recorded", () => {
		expect(readSavedModelPattern([modelChange("faux", "faux-1"), thinkingChange("high")])).toBe("faux/faux-1:high");
	});

	test("uses the latest model_change and latest thinking_level_change in the branch", () => {
		const entries: SessionEntry[] = [
			thinkingChange("low"),
			modelChange("faux", "faux-1"),
			sessionInfo("sub: finder"),
			modelChange("anthropic", "claude-sonnet-4"),
			thinkingChange("xhigh"),
		];

		expect(readSavedModelPattern(entries)).toBe("anthropic/claude-sonnet-4:xhigh");
	});
});

describe("chooseRevivedModel", () => {
	let world: ChildWorld;
	const parent = { model: { provider: "parent", id: "parent-model" } as Model<string>, thinkingLevel: "low" as const };
	beforeEach(async () => {
		world = await makeChildWorld({ faux: { models: [{ id: "faux-1", reasoning: true }, { id: "faux-2", reasoning: true }] } });
	});
	afterEach(() => world.dispose());

	test("falls back to the default pattern when the saved pattern is missing", async () => {
		const choice = await chooseRevivedModel(undefined, () => "faux/faux-2:medium", parent, world.environment.modelRuntime);

		expect(choice.model.id).toBe("faux-2");
		expect(choice.thinkingLevel).toBe("medium");
	});

	test("falls back to the default pattern when the saved pattern refers to an obsolete model", async () => {
		const choice = await chooseRevivedModel(
			"retired/old-model:high",
			() => "faux/faux-2:medium",
			parent,
			world.environment.modelRuntime,
		);

		expect(choice.model.id).toBe("faux-2");
		expect(choice.thinkingLevel).toBe("medium");
	});

	test("falls back to the parent choice when the saved pattern is obsolete and no default is set", async () => {
		const choice = await chooseRevivedModel("retired/old-model:high", () => undefined, parent, world.environment.modelRuntime);

		expect(choice).toEqual(parent);
	});

	test("uses the saved pattern over the default and parent when it resolves", async () => {
		const choice = await chooseRevivedModel(
			"faux/faux-1:high",
			() => "faux/faux-2:low",
			parent,
			world.environment.modelRuntime,
		);

		expect(choice.model.id).toBe("faux-1");
		expect(choice.thinkingLevel).toBe("high");
	});
});

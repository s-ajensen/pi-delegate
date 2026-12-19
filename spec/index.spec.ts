import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DefaultResourceLoader, SessionManager } from "@earendil-works/pi-coding-agent";
import { loadShared } from "../src/environment.ts";
import { HOTKEYS } from "../src/key.ts";
import { createChild } from "../src/spawn.ts";
import { makeChildWorld, type ChildWorld } from "./helpers/child-world.ts";
import { ignoreHandlers } from "./helpers/handlers.ts";
import { loadDelegate, PACKAGE_DIR } from "./helpers/load-extension.ts";

describe("pi-delegate extension", () => {
	test("registers the delegate and reply tools, the /sub command, and one shortcut per hotkey", async () => {
		const { extension } = await loadDelegate();

		expect([...extension.tools.keys()]).toEqual(["delegate", "reply"]);
		expect([...extension.commands.keys()]).toEqual(["sub"]);
		expect([...extension.shortcuts.keys()]).toEqual([...HOTKEYS]);
	});

	test("does not give the parent the report tool", async () => {
		const { extension } = await loadDelegate();

		expect(extension.tools.has("report")).toBe(false);
	});

	test("contributes the delegate skill through resources_discover, so a dropped-in copy has it too", async () => {
		const { extension } = await loadDelegate();
		const discover = extension.handlers.get("resources_discover")?.[0];
		if (!discover) throw new Error("no resources_discover handler");

		const result = (await discover({ type: "resources_discover", cwd: PACKAGE_DIR, reason: "startup" }, {} as never)) as {
			skillPaths?: string[];
		};

		expect(result.skillPaths).toHaveLength(1);
		expect(existsSync(join(result.skillPaths![0]!, "delegate", "SKILL.md"))).toBe(true);
	});

	test("renders the child's messages itself", async () => {
		const { extension } = await loadDelegate();

		expect(extension.messageRenderers.has("delegate_message")).toBe(true);
	});
});

describe("pi-delegate across a second load of the extension", () => {
	let world: ChildWorld;
	let previousAgentDir: string | undefined;
	beforeEach(async () => {
		world = await makeChildWorld();
		world.faux.setResponses([fauxAssistantMessage(fauxToolCall("report", { synopsis: "Found it." }))]);
		previousAgentDir = process.env.PI_CODING_AGENT_DIR;
		process.env.PI_CODING_AGENT_DIR = world.environment.agentDir;
	});
	afterEach(() => {
		if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
		world.dispose();
	});

	test("/sub still lists a child started before another loader loaded pi-delegate", async () => {
		const { extension } = await loadDelegate();
		const delegate = extension.tools.get("delegate")!.definition;
		const ctx = {
			cwd: world.environment.cwd,
			model: world.environment.model,
			thinkingLevel: undefined,
			sessionManager: { getSessionFile: () => "/parent.jsonl" },
		};
		await delegate.execute("call-1", { name: "finder", brief: "Find the thing." }, undefined, undefined, ctx as never);

		const again = new DefaultResourceLoader({
			cwd: world.environment.cwd,
			agentDir: world.environment.agentDir,
			additionalExtensionPaths: [PACKAGE_DIR],
		});
		await again.reload();

		const offered: string[][] = [];
		const notices: string[] = [];
		await extension.commands.get("sub")!.handler("", {
			cwd: world.environment.cwd,
			sessionManager: { getSessionFile: () => "/parent.jsonl" },
			ui: {
				select: async (_title: string, options: string[]) => {
					offered.push(options);
					return undefined;
				},
				notify: (message: string) => notices.push(message),
			},
		} as never);

		expect(notices).toEqual([]);
		expect(offered.flat().some((label) => label.includes("finder"))).toBe(true);
	});

	test("/sub offers a child that exists only on disk and resumes it when chosen", async () => {
		const { extension } = await loadDelegate();
		const orphan = await createChild(
			{
				...world.environment,
				openSession: () => SessionManager.create(world.environment.cwd, undefined, { parentSession: "/parent.jsonl" }),
			},
			{ name: "reader", brief: "Read the thing." },
		);
		await orphan.start(ignoreHandlers);
		orphan.session.dispose();
		const offered: string[][] = [];
		let opened = 0;
		const ctx = {
			cwd: world.environment.cwd,
			model: world.environment.model,
			thinkingLevel: undefined,
			sessionManager: { getSessionFile: () => "/parent.jsonl" },
			ui: {
				select: async (_title: string, options: string[]) => {
					offered.push(options);
					return options.find((label) => label.includes("reader"));
				},
				custom: async () => void opened++,
				notify: () => {},
			},
		};
		const sub = extension.commands.get("sub")!.handler;

		await sub("", ctx as never);
		await sub("", ctx as never);

		expect(offered[0]?.[0]).toMatch(/^       reader  finished /);
		expect(offered[1]?.[0]).toMatch(/^       reader  finished /);
		expect(opened).toBe(2);
	});

	test("reads delegate.json fresh on each spawn so edits take effect immediately", async () => {
		const { extension, nextMessage } = await loadDelegate();
		const delegate = extension.tools.get("delegate")!.definition;
		const ctx = {
			cwd: world.environment.cwd,
			model: world.environment.model,
			thinkingLevel: undefined,
			sessionManager: { getSessionFile: () => "/parent.jsonl" },
		};
		await delegate.execute("call-1", { name: "before-edit", brief: "First task." }, undefined, undefined, ctx as never);

		const catalog = (await loadShared({ cwd: world.environment.cwd, agentDir: world.environment.agentDir })).modelRuntime.getModels();
		const chosen = catalog.find((model) => model.id !== world.environment.model.id)!;
		writeFileSync(join(world.environment.agentDir, "delegate.json"), JSON.stringify({ model: `${chosen.provider}/${chosen.id}` }));

		const delivered = nextMessage((message) => message.details.name === "after-edit");
		await delegate.execute("call-2", { name: "after-edit", brief: "Second task." }, undefined, undefined, ctx as never);

		expect((await delivered).details.model).toBe(chosen.id);
	});

	const seedSavedChild = async (name: string) => {
		const catalog = (await loadShared({ cwd: world.environment.cwd, agentDir: world.environment.agentDir })).modelRuntime
			.getModels()
			.filter((model) => model.reasoning);
		const savedModel = catalog[0]!;
		const defaultModel = catalog.find((model) => model.id !== savedModel.id)!;

		const disk = SessionManager.create(world.environment.cwd, undefined, { parentSession: "/parent.jsonl" });
		disk.appendSessionInfo(`sub: ${name}`);
		disk.appendModelChange(savedModel.provider, savedModel.id);
		disk.appendThinkingLevelChange("high");
		disk.appendMessage(fauxAssistantMessage(fauxToolCall("report", { synopsis: "Done." })));

		writeFileSync(
			join(world.environment.agentDir, "delegate.json"),
			JSON.stringify({ model: `${defaultModel.provider}/${defaultModel.id}:low` }),
		);
		return savedModel;
	};

	test("reply revival preserves the child's saved model over delegate.json", async () => {
		const { extension, nextMessage } = await loadDelegate();
		const savedModel = await seedSavedChild("reader");
		const ctx = {
			cwd: world.environment.cwd,
			model: world.environment.model,
			thinkingLevel: undefined,
			sessionManager: { getSessionFile: () => "/parent.jsonl" },
		};
		const delivered = nextMessage((message) => message.details.name === "reader");

		await extension.tools.get("reply")!.definition.execute("call-1", { name: "reader", message: "Again." }, undefined, undefined, ctx as never);

		expect((await delivered).details.model).toBe(savedModel.id);
	});

	test("/sub preserves the child's saved model over delegate.json when resuming an on-disk child", async () => {
		const { extension, nextMessage } = await loadDelegate();
		const savedModel = await seedSavedChild("reader");
		const ctx = {
			cwd: world.environment.cwd,
			model: world.environment.model,
			thinkingLevel: undefined,
			sessionManager: { getSessionFile: () => "/parent.jsonl" },
			ui: {
				select: async (_title: string, options: string[]) => options.find((label) => label.includes("reader")),
				custom: async () => {},
				notify: () => {},
			},
		};

		await extension.commands.get("sub")!.handler("", ctx as never);
		const delivered = nextMessage((message) => message.details.name === "reader");
		await extension.tools.get("reply")!.definition.execute("call-1", { name: "reader", message: "Again." }, undefined, undefined, ctx as never);

		expect((await delivered).details.model).toBe(savedModel.id);
	});
});

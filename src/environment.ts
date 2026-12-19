import { join } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import {
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { ChildEnvironment } from "./spawn.ts";

export interface Home {
	cwd: string;
	agentDir: string;
}

export interface Shared extends Home {
	modelRuntime: ModelRuntime;
}

export interface Placement {
	model: Model<string>;
	thinkingLevel: ThinkingLevel | undefined;
	parentSessionFile: string | undefined;
	sessionDir?: string;
}

export async function loadShared(home: Home): Promise<Shared> {
	const modelRuntime = await ModelRuntime.create({
		authPath: join(home.agentDir, "auth.json"),
		modelsPath: join(home.agentDir, "models.json"),
		refreshOnCreate: false,
	});
	return { ...home, modelRuntime };
}

export async function buildEnvironment(shared: Shared, placement: Placement): Promise<ChildEnvironment> {
	const settingsManager = SettingsManager.create(shared.cwd, shared.agentDir);
	const resourceLoader = new DefaultResourceLoader({ cwd: shared.cwd, agentDir: shared.agentDir, settingsManager });
	await resourceLoader.reload();
	return {
		cwd: shared.cwd,
		agentDir: shared.agentDir,
		modelRuntime: shared.modelRuntime,
		model: placement.model,
		thinkingLevel: placement.thinkingLevel,
		resourceLoader,
		settingsManager,
		openSession: () =>
			SessionManager.create(shared.cwd, placement.sessionDir, { parentSession: placement.parentSessionFile }),
	};
}

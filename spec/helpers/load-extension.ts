import { createEventBus, discoverAndLoadExtensions } from "@earendil-works/pi-coding-agent";
import type { ChildMessage } from "../../src/deliver.ts";

export const PACKAGE_DIR = new URL("../..", import.meta.url).pathname;

export async function loadDelegate() {
	const result = await discoverAndLoadExtensions([PACKAGE_DIR], PACKAGE_DIR, PACKAGE_DIR, createEventBus());
	if (result.errors?.length) throw new Error(`extension failed to load: ${JSON.stringify(result.errors)}`);
	const extension = result.extensions.find((candidate) => candidate.tools.has("delegate"));
	if (!extension) throw new Error("pi-delegate not found among loaded extensions");
	const sent: ChildMessage[] = [];
	const waiters: ((message: ChildMessage) => void)[] = [];
	result.runtime.sendMessage = ((message: ChildMessage) => {
		sent.push(message);
		waiters.splice(0).forEach((wake) => wake(message));
	}) as never;
	const nextMessage = (predicate: (message: ChildMessage) => boolean): Promise<ChildMessage> => {
		const existing = sent.find(predicate);
		if (existing) return Promise.resolve(existing);
		return new Promise((resolve) => {
			const onMessage = (message: ChildMessage) => {
				if (predicate(message)) resolve(message);
				else waiters.push(onMessage);
			};
			waiters.push(onMessage);
		});
	};
	return { extension, sent, nextMessage };
}

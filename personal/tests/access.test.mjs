import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

import { patchAccess } from "../patch-access.mjs";

// main tracks pristine upstream files. Prepared source must pass with its actual patch.
const raw = readFileSync(new URL("../../apps/readest-app/src/utils/access.ts", import.meta.url), "utf8");
const prepared = existsSync(new URL("../build.json", import.meta.url));
const source = stripTypeScriptTypes(prepared ? raw : patchAccess(raw));
const MiB = 1024 ** 2;

// Bind named imports by exported symbol so moving a helper doesn't break its fixture.
// Only read literal constants; do not evaluate application modules or invent default values.
const src = fileURLToPath(new URL('../../apps/readest-app/src/', import.meta.url));
const fixtures = {
	jwtDecode: JSON.parse, supabase: {}, UserPlan: {}, FREE_PLAN_DEVICE_LIMIT: 3,
	DEFAULT_STORAGE_QUOTA: { free: 500 * MiB, plus: 5 * 1024 * MiB, pro: 20 * 1024 * MiB },
	DEFAULT_DAILY_TRANSLATION_QUOTA: { free: 1000, plus: 10000, pro: 100000 },
	DEFAULT_DAILY_TTS_QUOTA: { free: 0, plus: 10000, pro: 100000 },
	isWebAppPlatform: () => false, getDailyUsage: () => 42, getRuntimeConfig: () => null,
};

function literal(specifier, name, root) {
	if (!specifier.startsWith('@/') && !specifier.startsWith('.')) return;
	const base = path.resolve(root, specifier.startsWith('@/') ? specifier.slice(2) : 'utils/' + specifier);
	if (path.relative(root, base).startsWith('..')) return;
	const file = [base + '.ts', base + '/index.ts'].find(file => existsSync(file));
	if (!file) return;
	const declaration = /^export\s+const\s+(\w+)(?:\s*:\s*\w+)?\s*=\s*(true|false|null|-?\d[\d_]*(?:\.\d+)?|"[^"\\\n]*"|'[^'\\\n]*')(?:\s+as const)?\s*;\s*$/gm;
	for (const [, key, value] of readFileSync(file, 'utf8').matchAll(declaration)) {
		if (key !== name) continue;
		return /^['"]/.test(value) ? value.slice(1, -1) : JSON.parse(value.replaceAll('_', ''));
	}
}

async function loadAccess(personal = false, code = source, root = src) {
	const context = createContext({ process: { env: { NEXT_PUBLIC_PERSONAL_EDITION: String(personal) } } });
	const bindings = new Map();
	for (const [, names, specifier] of code.matchAll(/^\s*import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
		const exports = bindings.get(specifier) ?? Object.create(null);
		for (const item of names.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').split(',')) {
			const name = item.trim().split(/\s+as\s+/)[0];
			if (!name) continue;
			const value = Object.hasOwn(fixtures, name) ? fixtures[name] : literal(specifier, name, root);
			assert.notEqual(value, undefined, `Missing test fixture for ${name} from ${specifier}`);
			exports[name] = value;
		}
		bindings.set(specifier, exports);
	}
	const module = new SourceTextModule(code, { context });
	await module.link((specifier) => {
		const exports = bindings.get(specifier);
		assert.ok(exports, "Unexpected dependency: " + specifier);
		return new SyntheticModule(
			Object.keys(exports),
			function () {
				for (const [name, value] of Object.entries(exports))
					this.setExport(name, value);
			},
			{ context },
		);
	});
	await module.evaluate();
	return module.namespace;
}

test("personal edition opens customization and personal services without a purchase", async () => {
	const access = await loadAccess(true);
	for (const name of [
		"isCustomizationAllowed",
		"isCloudSyncAllowed",
		"isTTSCacheAllowed",
		"isAbsOfflineAllowed",
		"isNearbyPairingAllowed",
	]) {
		assert.equal(
			access[name]("free", false),
			true,
			name + " must work on a free account",
		);
		assert.equal(
			access[name]("purchase", false),
			true,
			name + " must work for storage buyers",
		);
	}
	for (const name of ["isCustomTranslatorAllowed", "isCustomTTSAllowed"]) {
		assert.equal(
			access[name](null),
			true,
			name + " must work without signing in",
		);
		assert.equal(access[name](JSON.stringify({ plan: "free" })), true);
	}
});

test("official storage purchase and account identity remain genuine", async () => {
	const access = await loadAccess(true);
	const token = JSON.stringify({
		plan: "free",
		storage_purchased_bytes: 1024 * MiB,
		storage_usage_bytes: 123,
		customization_purchased: false,
	});
	assert.equal(access.getSubscriptionPlan(token), "free");
	assert.equal(access.getUserProfilePlan(token), "purchase");
	assert.equal(access.getCustomizationPurchased(token), false);
	const storage = access.getStoragePlanData(token);
	assert.equal(storage.quota, 1524 * MiB);
	assert.equal(storage.usage, 123);
	assert.equal(storage.plan, "free");
	assert.equal(access.isSelfHosted(), false);
});

test("official paid service eligibility and quotas remain enforced", async () => {
	const access = await loadAccess(true);
	assert.equal(access.isEmailInPlan("free", false), false);
	assert.equal(access.isEmailInPlan("purchase", false), false);
	assert.equal(access.isEmailInPlan("plus", false), true);
	assert.equal(access.isEmailInPlan("free", true), true);
	assert.equal(access.isTTSInPlan("free"), false);
	assert.equal(access.isTTSInPlan("purchase"), false);
	assert.equal(access.isVoiceTierInPlan("pro", "plus"), false);
	assert.equal(access.getTTSQuota("free"), 0);
	assert.equal(access.getTranslationQuota("free"), 1000);
});

test("ordinary builds retain upstream authorization behavior", async () => {
	const access = await loadAccess(false);
	assert.equal(access.isCustomizationAllowed("free", false), false);
	assert.equal(access.isCloudSyncAllowed("free", false), false);
	assert.equal(access.isTTSCacheAllowed("free", false), false);
	assert.equal(access.isCustomTranslatorAllowed(null), false);
	assert.equal(access.isCustomTTSAllowed(null), false);
	assert.equal(access.isCustomizationAllowed("plus", false), true);
});

test('moved helpers, aliases and new literal constants resolve without guessing unknown values', async t => {
	const root = mkdtempSync(path.join(tmpdir(), 'readest-modules-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	writeFileSync(path.join(root, 'limits.ts'), 'export const LIMIT: number = 1_234;\nexport const DYNAMIC = compute();');
	const sample = `import { getDailyUsage as usage } from '@/moved/helpers';
		import { LIMIT as limit } from '@/limits';
		export const result = usage() + limit;`;
	assert.equal((await loadAccess(false, sample, root)).result, 1276);
	await assert.rejects(loadAccess(false, sample.replace('LIMIT', 'DYNAMIC'), root), /DYNAMIC from @\/limits/);
});

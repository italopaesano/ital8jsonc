/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { suite, test } from 'node:test';
import { EditedText, insertValue, parseStrict, removeValue, renameKey, setValue } from '../index.js';

// What a program really does to its configuration files: the start of ital8cms, its migrations, its admin panel. For each
// one the expected result is written by hand, as the lines that go away and those that come.

const open = (name: string) => fs.readFileSync(path.resolve('src/test/files/ital8cms', name), 'utf8');

/** The lines that are only in the old text, and only in the new one. In alphabetical order: many are equal, as `},`. */
function lines(before: string, after: string): { gone: string[]; come: string[] } {
	const only = (some: string, others: string) => {
		const left = others.split('\n');
		return some.split('\n').filter(line => {
			const at = left.indexOf(line);
			return at < 0 || !left.splice(at, 1);
		}).sort();
	};
	return { gone: only(before, after), come: only(after, before) };
}

function changes(before: string, result: EditedText, gone: string[], come: string[]): string {
	assert.deepStrictEqual(lines(before, result.text), { gone: [...gone].sort(), come: [...come].sort() });
	assert.deepStrictEqual(result.droppedComments, []);
	return result.text;
}

suite('what ital8cms does to its files', () => {

	test('at the start: a new key goes after another one, and the second time nothing changes', () => {
		const text = open('seo.json5');
		const after = changes(text, setValue(text, ['isInstalled'], 1, { after: 'schemaVersion' }), [], ['  "isInstalled": 1,']);
		assert.match(after, /"schemaVersion": 2, {2}\/\/ Versione[^\n]*\n {2}"isInstalled": 1,\n {2}"active": 1,/);
		assert.deepStrictEqual(setValue(after, ['isInstalled'], 1, { after: 'schemaVersion' }), { text: after, changed: false, droppedComments: [] });
	});

	test('a switch in a file full of explanations: one line changes', () => {
		const text = open('ital8Config.json5');
		const line = '    "enabled": false,                         // true = abilita HTTPS (default false: avvio HTTP pulito, nessun warning certificati)';
		changes(text, setValue(text, ['https', 'enabled'], true), [line], [line.replace('false,', 'true,')]);
	});

	test('a migration removes a rule: its comment goes with it, the explanation of the section stays', () => {
		const text = open('accessControl.json5');
		const after = changes(text, removeValue(text, ['customRules', '{{pluginPages}}/adminUsers/login.ejs']), [
			'',
			'    // Pagina di login (deve essere pubblica, o nessuno potrebbe autenticarsi)',
			'    "{{pluginPages}}/adminUsers/login.ejs": {',
			'      "requiresAuth": false,',
			'      "allowedRoles": [],',
			'      "isAuthEntryPoint": true',
			'    },'
		], []);
		assert.match(after, /→ "Superficie riservata"\.\n\n {4}\/\/ Pagina di logout: varco in uscita, stessa logica\n/);
	});

	test('a migration renames a rule: only its name changes', () => {
		const text = open('accessControl.json5');
		changes(text, renameKey(text, ['customRules', '{{pluginPages}}/adminUsers/login.ejs'], '/pluginPages/adminUsers/login.ejs'),
			['    "{{pluginPages}}/adminUsers/login.ejs": {'], ['    "/pluginPages/adminUsers/login.ejs": {']);
	});

	test('a new default reaches an old file, at any depth, and what the user chose stays', () => {
		const text = open('seo.json5');
		let after = setValue(text, ['custom', 'siteName'], 'Mine').text;
		for (const [where, value] of [[['custom', 'newFeature'], { enabled: false, paths: [] }], [['custom', 'organization', 'vatNumber'], '']] as [string[], unknown][]) {
			after = insertValue(after, where, value).text;
		}
		const value = parseStrict(after);
		assert.deepStrictEqual([value.custom.siteName, value.custom.newFeature, value.custom.organization.vatNumber], ['Mine', { enabled: false, paths: [] }, '']);
		changes(text, { text: after, changed: true, droppedComments: [] }, [
			'    "siteName": "",                     // Nome del sito (es. "Azienda XYZ")',
			'      "socialProfiles": []              // Array URL profili social' // it was the last one: now it needs a comma
		], [
			'    "siteName": "Mine",                     // Nome del sito (es. "Azienda XYZ")',
			'      "socialProfiles": [],              // Array URL profili social',
			'      "vatNumber": ""',
			'    "newFeature": {',
			'      "enabled": false,',
			'      "paths": []',
			'    },'
		]);
	});

	test('the first rule in a list that has only examples in its comments, and then a second one', () => {
		const text = open('redirectMap.json5');
		const first = changes(text, insertValue(text, ['redirects', -1], { from: '/a', to: '/b' }), [],
			['    {', '      "from": "/a",', '      "to": "/b",', '    },']);
		assert.match(first, /"redirects": \[\n {4}\{\n {6}"from": "\/a",\n {6}"to": "\/b",\n {4}\},\n {4}\/\/ Esempio: redirect esatto\n/);
		const second = changes(first, insertValue(first, ['redirects', -1], { from: '/c', to: '/d' }), [],
			['    {', '      "from": "/c",', '      "to": "/d",', '    },']);
		assert.deepStrictEqual(parseStrict(second).redirects, [{ from: '/a', to: '/b' }, { from: '/c', to: '/d' }]);
		assert.strictEqual(removeValue(removeValue(second, ['redirects', 0]).text, ['redirects', 0]).text, text);
	});

	test('the panel turns a rule on, in a file without quotes: found by name, changed in its place', () => {
		const text = open('sentinelRules.json5');
		const index = parseStrict(text).rules.findIndex((rule: any) => rule.name === 'canary-token-used');
		const { text: after } = setValue(text, ['rules', index, 'action'], 'block');
		const at = after.indexOf('"block"', after.indexOf('name: "canary-token-used"'));
		assert.strictEqual(after, text.substring(0, at) + '"monitor"'.replace('monitor', 'block') + text.substring(at + '"monitor"'.length));
		assert.strictEqual(text.substring(at, at + '"monitor"'.length), '"monitor"');
	});

	test('a migration adds a rule between two others, written as they are', () => {
		const text = open('sentinelRules.json5');
		const index = parseStrict(text).rules.findIndex((rule: any) => rule.name === 'canary-token-used');
		const rule = { name: 'new-rule', enabled: true, match: { path: '/x', 'status-code': 404 } };
		const after = changes(text, insertValue(text, ['rules', index], rule), [], [
			'    {',
			'      name: "new-rule",',
			'      enabled: true,',
			'      match: {',
			'        path: "/x",',
			'        "status-code": 404,',
			'      },',
			'    },'
		]);
		// before the title of the next one, that is its comment
		assert.match(after, /"status-code": 404,\n {6}\},\n {4}\},\n {4}\/\/ ─+\n {4}\/\/ TOKEN ESCA/);
	});

	test('the panel saves the whole form: only the fields that are different change', () => {
		const text = open('rateLimiter.json5');
		const form = parseStrict(text);
		const numbers = Object.keys(form.custom).filter(key => typeof form.custom[key] === 'number');
		form.custom[numbers[0]] += 1;
		const { gone, come } = lines(text, setValue(text, [], JSON.parse(JSON.stringify(form))).text);
		assert.deepStrictEqual([gone.length, come.length], [1, 1]);
		assert.strictEqual(come[0].replace(/\d+/, ''), gone[0].replace(/\d+/, ''));
	});

	test('the panel saves the form without having changed anything', () => {
		for (const name of fs.readdirSync(path.resolve('src/test/files/ital8cms'))) {
			const text = open(name);
			assert.strictEqual(setValue(text, [], JSON.parse(JSON.stringify(parseStrict(text)))).text, text, name);
		}
	});

	test('items of a menu change place: each one takes its comment along', () => {
		const text = open('navbar.json5');
		const left: any[] = parseStrict(text).sections.left;
		const order = [...left.slice(1), left[0]]; // the first becomes the last
		const { text: after, droppedComments } = setValue(text, ['sections', 'left'], order);
		assert.deepStrictEqual(droppedComments, []);
		assert.deepStrictEqual(parseStrict(after).sections.left, order);
		const comments = (t: string) => t.split('\n').filter(line => line.trim().startsWith('//')).sort();
		assert.deepStrictEqual(comments(after), comments(text));
		assert.match(after, /"left": \[\n {6}\/\/ Visible only when NOT authenticated\n/);
		assert.match(after, /\n {6}\/\/ Always visible\n {6}\{\n {8}"label": "Home",/);
	});

	test('a role is given to an item, and taken away', () => {
		const text = open('navbar.json5');
		const left: any[] = parseStrict(text).sections.left;
		const index = left.findIndex(item => Array.isArray(item.allowedRoles));
		const where = ['sections', 'left', index, 'allowedRoles'];
		const roles: number[] = left[index].allowedRoles;
		const given = setValue(text, where, [...roles, 100]).text;
		const line = lines(text, given);
		assert.deepStrictEqual([line.gone.length, line.come.length], [1, 1]);
		assert.strictEqual(line.come[0], line.gone[0].replace(']', ', 100]'));
		assert.strictEqual(setValue(given, where, roles).text, text);
	});

	test('a user broke the file by hand: nobody writes on it, and the error says where', () => {
		const text = open('ital8Config.json5');
		const broken = text.replace('"enabled": false,                         // true = abilita HTTPS', '"enabled": fasle,                         // true = abilita HTTPS');
		const line = text.substring(0, text.indexOf('// true = abilita HTTPS')).split('\n').length;
		for (const run of [() => parseStrict(broken), () => setValue(broken, ['httpPort'], 1), () => removeValue(broken, ['https'])]) {
			assert.throws(run, { name: 'SyntaxError', message: `Value expected at line ${line}, column 16`, line, column: 16 });
		}
	});
});

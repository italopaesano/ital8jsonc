/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { suite, test } from 'node:test';
import {
	applyEdits, createScanner, EditedText, findNodeAtLocation, findNodeAtOffset, format, getLocation, getNodePath, getNodeValue, insertValue, JSONPath, modify,
	parse, ParseError, parseStrict, parseTree, removeValue, renameKey, setValue, stripComments, SyntaxKind, visit
} from '../main.js';
import { keyStyles, pieces, Place, places, read } from './oracle.js';
import { Random, rounds } from './random.js';

// The files in src/test/files, each one with every key it has. Nothing here knows what they contain: what must happen is
// worked out from the text, by the reader in oracle.ts and by looking at the lines.

const FOLDER = path.resolve('src/test/files');
const FILES = fs.readdirSync(FOLDER, { recursive: true }).map(String).filter(name => /\.json[c5]?$/.test(name)).sort();
const ACCEPT_ALL = { allowTrailingComma: true, allowUnquotedKeys: true };
const NEW = 'zz new'; // no file has it, as a key or as a value

const comments = (text: string) => pieces(text).filter(({ kind }) => kind === 'comment').map(piece => piece.text);
const sorted = (items: string[]) => [...items].sort();
const isInside = (inner: JSONPath, outer: JSONPath) => outer.every((segment, i) => inner[i] === segment);
const at = (value: any, where: JSONPath) => where.reduce((holder, segment) => holder[segment], value);

/** A copy of the value with a change made by hand. */
function changed(text: string, where: JSONPath, change: (holder: any, last: any) => void): any {
	const value = read(text);
	change(at(value, where.slice(0, -1)), where[where.length - 1]);
	return value;
}
const drop = (holder: any, last: any) => Array.isArray(holder) ? holder.splice(last, 1) : delete holder[last];

/** What a result must be, whatever was asked: readable, with the right value, and with a message that says it all if not. */
function check(what: string, before: string, result: EditedText, value: any): void {
	let now: any;
	try {
		now = read(result.text);
	} catch (error) {
		throw new Error(`${what}\n${error}\n${difference(before, result.text)}`);
	}
	assert.deepStrictEqual(now, value, `${what}\n${difference(before, result.text)}`);
}

/** The lines that are different, to read a failure without the whole file. */
function difference(before: string, after: string): string {
	const [a, b] = [before, after].map(text => text.split('\n'));
	let start = 0;
	while (start < a.length && a[start] === b[start]) {
		start++;
	}
	let end = 0;
	while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) {
		end++;
	}
	const show = (all: string[], sign: string) => all.slice(Math.max(0, start - 2), all.length - Math.max(0, end - 2)).slice(0, 40).map(line => sign + line).join('\n');
	return `from line ${start + 1}:\n${show(a, '- ')}\n${show(b, '+ ')}`;
}

/** The lines of a text without what a removal is allowed to change: empty lines, last commas, space inside empty brackets. */
function essence(text: string): string[] {
	return text.replace(/([[{])\s*([\]}])/g, '$1$2').split(/\r\n|\r|\n/).map(line => line.replace(/,(?=\s*(\/\/.*|\/\*.*\*\/)?\s*$)/, '').trimEnd()).filter(line => line);
}

/**
 * What must be left without a value that has its lines for itself: takes away its lines and those of the comments right
 * above. This is how rules 1, 2 and 3 of the README look to somebody who edits the file by hand.
 */
function withoutLines(text: string, place: Place): string | undefined {
	const lineStart = (offset: number) => text.lastIndexOf('\n', offset - 1) + 1;
	const lineEnd = (offset: number) => (text.indexOf('\n', offset) + 1 || text.length + 1) - 1;
	const above = pieces(text).filter(({ kind }) => kind === 'comment');
	let start = lineStart(place.start);
	const end = lineEnd(place.end);
	if (text.substring(start, place.start).trim() || !/^\s*,?\s*(\/\/.*|\/\*(?:(?!\*\/).)*\*\/)?\s*$/.test(text.substring(place.end, end))) {
		return undefined; // there is something else on its lines
	}
	const next = pieces(text).find(piece => piece.start >= place.end && piece.kind !== 'blank' && piece.kind !== 'comment');
	if (next && next.text === ',' && next.start > end) {
		return undefined; // its comma is on another line
	}
	for (let found = true; found;) {
		// a comment that ends on the line above, and starts its own line
		const comment = above.find(({ start: s, end: e }) => e <= start && lineEnd(e) + 1 === start && !text.substring(e, start).trim() && !text.substring(lineStart(s), s).trim());
		found = !!comment;
		start = comment ? lineStart(comment.start) : start;
	}
	return text.substring(0, start) + text.substring(end + 1);
}

for (const file of FILES) {
	suite(file, () => {
		const text = fs.readFileSync(path.join(FOLDER, file), 'utf8');
		const all = places(text);
		const items = all.slice(1); // all but the root
		const containers = all.filter(place => place.isArray || place.isObject);
		const scalars = items.filter(place => !place.isArray && !place.isObject);
		const eol = text.includes('\r\n') ? '\r\n' : '\n';
		const random = new Random(file.length * 7919);
		/** All of them, or some if they are many. */
		const few = (some: Place[], most = rounds(40)) => some.length <= most ? some : some.filter(() => random.below(some.length) < most);
		const styles = keyStyles(text);
		const show = (place: Place) => JSON.stringify(place.path);

		test('is read in the same way by a reader that has nothing in common', () => {
			assert.deepStrictEqual(parseStrict(text), read(text));
			assert.deepStrictEqual(parseStrict('\ufeff' + text), read(text));
			assert.deepStrictEqual(parseStrict(text.replace(/\r?\n/g, '\r\n')), read(text));
			assert.deepStrictEqual(parseStrict(text.replace(/\r?\n/g, '\r')), read(text));
		});

		test('the functions of jsonc-parser agree with each other', () => {
			const errors: ParseError[] = [];
			const root = parseTree(text, errors, ACCEPT_ALL)!;
			assert.deepStrictEqual(errors, []);
			assert.deepStrictEqual(JSON.parse(JSON.stringify(getNodeValue(root))), read(text));
			for (const place of all) {
				const node = findNodeAtLocation(root, place.path)!;
				assert.deepStrictEqual([node.offset, node.offset + node.length], [place.valueStart, place.end], show(place));
				assert.deepStrictEqual(getNodePath(node), place.path);
				assert.deepStrictEqual(getNodePath(findNodeAtOffset(root, place.valueStart)!), place.path);
			}
			if (!styles.bare) { // getLocation does not know keys without quotes
				for (const place of scalars) {
					assert.deepStrictEqual(getLocation(text, place.valueStart).path, place.path);
				}
			}

			// the events of visit are enough to count everything again
			let [open, keys, values, seen] = [0, 0, 0, 0];
			visit(text, {
				onObjectBegin: () => { open++; }, onArrayBegin: () => { open++; }, onObjectProperty: () => { keys++; }, onLiteralValue: () => { values++; },
				onComment: () => { seen++; }, onError: error => assert.fail(`error ${error}`)
			}, ACCEPT_ALL);
			assert.deepStrictEqual([open, values, seen], [containers.length, all.length - containers.length, comments(text).length]);
			assert.strictEqual(keys, items.filter(({ path: p }) => typeof p[p.length - 1] === 'string').length);

			assert.deepStrictEqual(comments(stripComments(text)), []);
			assert.deepStrictEqual(read(stripComments(text)), read(text));
			const blanked = stripComments(text, ' ');
			assert.deepStrictEqual([blanked.length, read(blanked)], [text.length, read(text)]);

			const scanner = createScanner(text);
			const scanned: string[] = [];
			while (scanner.scan() !== SyntaxKind.EOF) {
				if (scanner.getToken() !== SyntaxKind.Trivia && scanner.getToken() !== SyntaxKind.LineBreakTrivia) {
					scanned.push(text.substring(scanner.getTokenOffset(), scanner.getPosition()));
				}
			}
			assert.deepStrictEqual(scanned, pieces(text).filter(({ kind }) => kind !== 'blank').map(piece => piece.text));
		});

		test('removeValue: each value goes away with its lines, and nothing else does', () => {
			for (const place of few(items)) {
				const result = removeValue(text, place.path);
				check(`removeValue ${show(place)}`, text, result, changed(text, place.path, drop));
				const expected = withoutLines(text, place);
				if (expected !== undefined) {
					assert.deepStrictEqual(essence(result.text), essence(expected), `removeValue ${show(place)}\n${difference(text, result.text)}`);
				}
				const inside = comments(text.substring(place.start, place.end));
				const left = comments(result.text);
				assert.ok(left.length <= comments(text).length - inside.length);
				assert.deepStrictEqual(result.droppedComments, []);
			}
		});

		test('setValue and renameKey: only those characters change, and can change back', () => {
			for (const place of few(scalars)) {
				const value = typeof place.value === 'number' ? place.value + 1 : NEW;
				const { text: after } = setValue(text, place.path, value);
				assert.strictEqual(after, text.substring(0, place.valueStart) + JSON.stringify(value) + text.substring(place.end), show(place));
				if (JSON.stringify(place.value) === text.substring(place.valueStart, place.end)) {
					assert.strictEqual(setValue(after, place.path, place.value).text, text, show(place));
				}
			}
			for (const place of few(items)) {
				const key = place.path[place.path.length - 1];
				if (typeof key === 'string') {
					const written = text.substring(place.start, place.valueStart);
					const { text: after } = renameKey(text, place.path, NEW);
					assert.strictEqual(after.length - text.length, JSON.stringify(NEW).length - /^("(\\.|[^"])*"|[\w$]+)/.exec(written)![0].length, show(place));
					if (!(styles.quoted && styles.bare)) { // with both, there is no way to know if it had them
						assert.strictEqual(renameKey(after, [...place.path.slice(0, -1), NEW], key).text, text, show(place));
					}
				}
			}
		});

		test('insertValue: the lines that were there stay as they are, and removing gives them back', () => {
			for (const holder of few(containers, rounds(15))) {
				const isEmpty = holder.count === 0;
				const inner = text.substring(holder.valueStart + 1, holder.end - 1);
				for (let i = 0; i <= holder.count; i++) {
					const children = items.filter(({ path: p }) => p.length === holder.path.length + 1 && isInside(p, holder.path));
					const where = [...holder.path, holder.isArray ? i : NEW];
					const near = children[i] && holder.isObject ? { [random.pick(['before', 'after'])]: String(children[i].path[holder.path.length]) } : {};
					const value = random.pick<unknown>([NEW, { [NEW]: [NEW] }, [NEW, NEW]]);
					const result = insertValue(text, where, value, near);
					const what = `insertValue ${JSON.stringify(where)} ${JSON.stringify(value)} ${JSON.stringify(near)}`;
					check(what, text, result, changed(text, where, (h, last) => Array.isArray(h) ? h.splice(last, 0, value) : h[last] = value));
					assert.deepStrictEqual(comments(result.text), comments(text), what);
					if (!isEmpty || inner === '') {
						const back = removeValue(result.text, where).text;
						assert.strictEqual(back, text, `${what}, and then removed\n${difference(text, back)}`);
					}
				}
			}
		});

		test('setValue with the whole document gives the same text as the single change', () => {
			for (const place of few(items)) {
				const single = random.once(2) ? removeValue(text, place.path) : setValue(text, place.path, NEW);
				const whole = setValue(text, [], read(single.text));
				const what = `${show(place)}\nthe single change:\n${difference(text, single.text)}\nthe whole document:\n${difference(text, whole.text)}`;
				const isElement = typeof place.path[place.path.length - 1] === 'number';
				if (!isElement) {
					assert.strictEqual(whole.text, single.text, what);
				} else {
					// among elements that are equal, or all different, it can choose another one: then the value is the same
					check(what, text, whole, read(single.text));
				}
			}
			assert.deepStrictEqual(setValue(text, [], read(text)), { text, changed: false, droppedComments: [] });
		});

		test('the same change gives the same text with other line breaks, tabs, or a byte order mark', () => {
			const unix = text.replace(/\r\n/g, '\n');
			const ways: [string, (t: string) => string][] = [
				['Windows line breaks', t => t.replace(/\n/g, '\r\n')],
				['old Mac line breaks', t => t.replace(/\n/g, '\r')],
				['byte order mark', t => '\ufeff' + t],
				['one more level', t => t.replace(/^(?=.)/gm, '\t')]
			];
			const changes: ((t: string, place: Place) => EditedText)[] = [
				(t, { path: p }) => removeValue(t, p),
				(t, { path: p }) => setValue(t, p, { [NEW]: [1, {}] }),
				(t, { path: p }) => insertValue(t, typeof p[p.length - 1] === 'number' ? p : [...p.slice(0, -1), NEW], [NEW, { a: 1 }])
			];
			for (const place of few(items)) {
				const change = random.pick(changes);
				const [name, way] = random.pick(ways);
				const straight = way(change(unix, place).text);
				const other = change(way(unix), place).text;
				assert.strictEqual(other, straight, `${name}, ${show(place)}\n${difference(straight, other)}`);
			}
		});

		test('two changes in different places can be made in any order', () => {
			for (let i = 0; i < Math.min(rounds(60), items.length * items.length); i++) {
				const [a, b] = [random.pick(items), random.pick(items)];
				if (isInside(a.path.slice(0, -1), b.path.slice(0, -1)) || isInside(b.path.slice(0, -1), a.path.slice(0, -1))) {
					continue;
				}
				const one = (t: string) => setValue(t, a.path, NEW).text;
				const two = (t: string) => typeof b.path[b.path.length - 1] === 'string' ? renameKey(t, b.path, NEW).text : removeValue(t, b.path).text;
				assert.strictEqual(two(one(text)), one(two(text)), `${show(a)} and ${show(b)}`);
			}
		});

		test('many changes, one after the other', () => {
			for (let round = 0; round < rounds(3); round++) {
				let now = text;
				let value = read(text);
				for (let i = 0; i < 25; i++) {
					const some = places(now);
					const place = random.pick(some);
					const where = place.path;
					const added = random.pick<unknown>([i, `new ${i}`, [i], { n: i }, [], {}, null]);
					let result: EditedText;
					if (place.isArray && random.once(2)) {
						const index = random.below(place.count + 1);
						result = insertValue(now, [...where, index], added);
						at(value, where).splice(index, 0, added);
					} else if (place.isObject && random.once(2)) {
						result = setValue(now, [...where, `key ${i}`], added);
						at(value, where)[`key ${i}`] = added;
					} else if (where.length === 0) {
						continue;
					} else if (random.once(2)) {
						result = removeValue(now, where);
						drop(at(value, where.slice(0, -1)), where[where.length - 1]);
					} else {
						result = setValue(now, where, added);
						at(value, where.slice(0, -1))[where[where.length - 1]] = added;
					}
					value = JSON.parse(JSON.stringify(value)); // `added` must not be in two places
					check(`change ${i} of round ${round}, at ${JSON.stringify(where)}`, now, result, value);
					now = result.text;
				}
				const old = sorted(comments(text));
				assert.ok(comments(now).every(comment => old.includes(comment)), 'a comment that was not there');
			}
		});

		test('modify: the right value, and no comment lost', () => {
			if (styles.bare) {
				return; // modify does not know keys without quotes
			}
			const formattingOptions = { insertSpaces: !text.includes('\n\t'), tabSize: /\n( +)\S/.exec(text)?.[1].length ?? 2, eol };
			for (const place of few(items)) {
				const options = random.once(2) ? { formattingOptions } : {};
				const removed = applyEdits(text, modify(text, place.path, undefined, options));
				check(`modify, removing ${show(place)}`, text, { text: removed, changed: true, droppedComments: [] }, changed(text, place.path, drop));
				const ours = removeValue(text, place.path).text;
				assert.deepStrictEqual(comments(removed), comments(ours), `modify, removing ${show(place)}\n${difference(text, removed)}`);
			}
			for (const holder of containers) {
				const where = [...holder.path, holder.isArray ? -1 : NEW];
				const added = applyEdits(text, modify(text, where, 1, random.once(2) ? { formattingOptions } : {}));
				check(`modify, adding ${JSON.stringify(where)}`, text, { text: added, changed: true, droppedComments: [] },
					changed(text, where, (h, last) => Array.isArray(h) ? h.push(1) : h[last] = 1));
				assert.deepStrictEqual(comments(added), comments(text));
			}
		});

		test('format: only the blanks change, and only once', () => {
			const written = (t: string) => pieces(t).filter(({ kind }) => kind !== 'blank').map(piece => piece.text);
			for (const options of [{ tabSize: 2, insertSpaces: true }, { tabSize: 4, insertSpaces: false }, { tabSize: 4, insertSpaces: true, keepLines: true }]) {
				const once = applyEdits(text, format(text, undefined, { ...options, eol }));
				assert.deepStrictEqual(written(once), written(text));
				assert.strictEqual(applyEdits(once, format(once, undefined, { ...options, eol })), once);
				for (const place of random.list(8, () => random.pick(all))) {
					const part = applyEdits(text, format(text, { offset: place.start, length: place.end - place.start }, { ...options, eol }));
					assert.deepStrictEqual(written(part), written(text), show(place));
				}
			}
		});

		test('broken on purpose: refused by both readers, or read in the same way', () => {
			const outcome = (reader: (t: string) => any, t: string) => {
				try {
					return { value: reader(t) };
				} catch (error) {
					assert.ok(error instanceof SyntaxError, String(error));
					return 'refused';
				}
			};
			const junk = [',', ':', '{', '}', '[', ']', '"', '\\', '/', '//', '/*', '*/', '0', '.', '-', 'x', 'true', '\n', '\u00a0', '\'', '#'];
			let refused = 0;
			const count = rounds(60);
			for (let i = 0; i < count; i++) {
				// some characters more, some less, or the end is missing
				const where = random.below(text.length);
				const broken = random.once(6) ? text.substring(0, where) : text.substring(0, where) + random.pick(['', ...junk]) + text.substring(where + random.below(3));
				const expected = outcome(read, broken);
				const near = () => JSON.stringify(broken.substring(where - 40, where + 40));
				assert.deepStrictEqual(outcome(parseStrict, broken), expected, `at ${where}: ${near()}`);
				refused += expected === 'refused' ? 1 : 0;

				// who changes a broken text gets an error, and who only looks at it gets what there is
				const place = random.pick(items);
				if (expected === 'refused') {
					assert.throws(() => removeValue(broken, place.path), SyntaxError, near());
					assert.throws(() => setValue(broken, place.path, 1), SyntaxError, near());
				}
				parse(broken);
				stripComments(broken);
				getLocation(broken, where);
				applyEdits(broken, format(broken, undefined, { tabSize: 2, insertSpaces: true }));
				for (const value of [undefined, 1]) {
					try {
						applyEdits(broken, modify(broken, place.path, value, { formattingOptions: { tabSize: 2, insertSpaces: true } }));
					} catch (error) {
						assert.match(String(error), /^Error: Can not (add|remove)/, near()); // it says so when there is no place for it
					}
				}
			}
			assert.ok(refused > count / 10, `only ${refused} of ${count} were broken`);
		});
	});
}

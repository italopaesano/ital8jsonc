/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { Buffer } from 'node:buffer';
import * as process from 'node:process';
import { suite, test } from 'node:test';
import { extend, JsoncEditError, JsoncSyntaxError } from '../index.js';
import { applyEdits, format, getLocation, JSONPath, modify, parse as parseTolerantly, parseTree, stripComments } from '../main.js';
import { all, insertValue, parse, removeValue, renameKey, setValue } from './extended.js';
import { owners, read } from './oracle.js';
import { Random, rounds } from './random.js';

// What an independent review found before the first version. Each suite is one finding, looked at from all its sides: the
// other functions, objects and arrays, one line and many.

const FORMATTING = { formattingOptions: { tabSize: 2, insertSpaces: true } };
const many = (count: number, item: (i: number) => string, separator = ',') => Array.from({ length: count }, (_, i) => item(i)).join(separator);

/**
 * Runs something that used to take tens of seconds. The limit is far above what it takes now, for slow machines. It is the
 * time of the processor, and not of the clock: the machine can have something else to do.
 */
function quickly(name: string, run: () => unknown, limit = 4000): void {
	const started = process.cpuUsage();
	run();
	const { user, system } = process.cpuUsage(started);
	const time = Math.round((user + system) / 1000);
	assert.ok(time < limit, `${name}: ${time} ms`);
}

suite('review: repeated values in an array', () => {

	/** One value for each line, with a comment that says in which place it is. */
	const lined = (values: unknown[]) => `[\n${values.map((value, i) => `  // above ${i}\n  ${JSON.stringify(value)}${i < values.length - 1 ? ',' : ''} // beside ${i}`).join('\n')}\n]`;
	const comments = (text: string) => owners(text).map(({ comment, path }) => [comment, path[0]]);

	test('what is in its place stays there: the days of the week', () => {
		const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
		const week = (hours: unknown[]) => `[\n${hours.map((h, i) => `  ${JSON.stringify(h)}${i < 4 ? ',' : ''} // ${days[i]}`).join('\n')}\n]`;
		const cases: [unknown[], unknown[]][] = [
			[[8, 8, 8, 8, 8], [6, 8, 8, 8, 4]],
			[[8, 8, 8, 8, 8], [8, 8, 6, 8, 8]],
			[[true, false, true, false, true], [false, true, false, true, false]],
			[[null, null, 1, null, null], [null, 1, null, 1, null]],
			[[8, 6, 8, 6, 8], [6, 8, 6, 8, 6]]
		];
		for (const [before, after] of cases) {
			assert.deepStrictEqual(setValue(week(before), [], after), { text: week(after), changed: true, droppedComments: [] });
		}
	});

	test('as changing them one at a time, when no value can be recognized in another place', () => {
		let compared = 0;
		for (let seed = 1; seed <= rounds(4000); seed++) {
			const random = new Random(seed * 7919);
			const values = random.pick([[0, 1], [true, false, null], ['a', 'b'], [{ open: true }, { open: false }], [[1], [2], [1, 2]]]);
			const old = Array.from({ length: 2 + random.below(7) }, () => random.pick<unknown>(values));
			const next = old.map(value => random.once(3) ? random.pick<unknown>(values) : value);
			const count = (some: unknown[], value: unknown) => some.filter(other => JSON.stringify(other) === JSON.stringify(value)).length;
			const changed = old.map((_, i) => i).filter(i => JSON.stringify(old[i]) !== JSON.stringify(next[i]));
			// from the first that is different to the last: a value that is there once, before and after, may have moved
			const [from, to] = [changed[0], changed[changed.length - 1] + 1];
			if (changed.length === 0 || values.some(value => count(old.slice(from, to), value) === 1 && count(next.slice(from, to), value) === 1)) {
				continue;
			}
			const text = lined(old);
			const single = changed.reduce((t, i) => setValue(t, [i], next[i]).text, text);
			const whole = setValue(text, [], next);
			assert.strictEqual(whole.text, single, `${JSON.stringify(old)} -> ${JSON.stringify(next)}`);
			assert.deepStrictEqual(whole.droppedComments, []);
			compared++;
		}
		assert.ok(compared > 500, `only ${compared}`);
	});

	test('some more, or some less: those at the start and at the end keep theirs', () => {
		const text = lined([8, 8, 8, 8, 8]);
		assert.deepStrictEqual(comments(setValue(text, [], [8, 8, 8]).text), [0, 1, 2].flatMap(i => [[`// above ${i}`, i], [`// beside ${i}`, i]]));
		assert.deepStrictEqual(comments(setValue(text, [], [8, 8, 8, 8, 8, 8, 8]).text), comments(text));
		const mixed = lined([1, 8, 8, 2]);
		assert.deepStrictEqual(comments(setValue(mixed, [], [1, 8, 2]).text), [['// above 0', 0], ['// beside 0', 0], ['// above 1', 1], ['// beside 1', 1], ['// above 3', 2], ['// beside 3', 2]]);
	});

	test('a value that is there only once is still recognized, among others that are repeated', () => {
		const { text, droppedComments } = setValue(lined([8, 5, 8, 8]), [], [8, 8, 8, 5]);
		assert.deepStrictEqual(droppedComments, []);
		assert.deepStrictEqual(comments(text).filter(([comment]) => /1$/.test(String(comment))), [['// above 1', 3], ['// beside 1', 3]]);
		assert.strictEqual(comments(text).length, 8);
	});

	test('as many equal values as before, as many comments: also when there are too many to compare', () => {
		for (const count of [3, 50, 3000]) {
			// none is in its place, and there is one more: the two lists have to be compared from the start to the end
			const old = Array.from({ length: count * 2 }, (_, i) => i % 2);
			const next = [...Array.from({ length: count }, () => 1), 'new', ...Array.from({ length: count }, () => 0)];
			quickly(`${count} of each`, () => {
				const { text, droppedComments } = setValue(lined(old), [], next);
				assert.deepStrictEqual(droppedComments, []);
				assert.strictEqual(new Set(comments(text).map(([comment]) => comment)).size, count * 4);
			});
		}
	});

	/** The same, with a section now and then: it stays where it is, and shows who has been written again. */
	const withSections = (values: unknown[], every = 2) => `[\n${values.map((value, i) => (i > 0 && i % every === 0 ? `\n  // section ${i}\n\n` : '')
		+ `  // above ${i}\n  ${JSON.stringify(value)}${i < values.length - 1 ? ',' : ''} // beside ${i}`).join('\n')}\n]`;

	test('less of the same: as removing the elements one at a time', () => {
		let several = 0;
		for (let seed = 1; seed <= rounds(1500); seed++) {
			const random = new Random(seed * 1299709);
			const old = Array.from({ length: 3 + random.below(5) }, () => random.below(3));
			const next = old.filter(() => !random.once(3));
			const text = withSections(old);
			// among equal elements there can be more than one way to do it: any of them is good
			const ways = new Set<string>();
			for (let mask = 0; mask < 1 << old.length; mask++) {
				if (JSON.stringify(old.filter((_, i) => !(mask & 1 << i))) === JSON.stringify(next)) {
					ways.add(old.reduce((t, _, i) => mask & 1 << i ? removeValue(t, [i - old.filter((__, k) => k < i && mask & 1 << k).length]).text : t, text));
				}
			}
			const result = setValue(text, [], next);
			assert.ok(ways.has(result.text), `${JSON.stringify(old)} -> ${JSON.stringify(next)}\n${result.text}`);
			assert.deepStrictEqual(result.droppedComments, []);
			several += ways.size > 1 ? 1 : 0;
		}
		assert.ok(several > 100, `only ${several} with more than one way`);
	});

	test('more of the same: the old elements stay, with all that is around them', () => {
		for (let seed = 1; seed <= rounds(1500); seed++) {
			const random = new Random(seed * 1299721);
			const old = Array.from({ length: 1 + random.below(6) }, () => random.below(3));
			const next: unknown[] = [];
			for (const value of old) {
				next.push(...random.list(3, () => random.below(3)), value);
			}
			next.push(...random.list(3, () => random.below(3)));
			const text = withSections(old);
			const result = setValue(text, [], next);
			// without the lines of the new ones, it is the same text: but for the commas
			const lines = (some: string) => some.split('\n').map(line => line.replace(',', ''));
			const left = lines(result.text);
			const places = lines(text).filter(line => line).map(line => left.indexOf(line));
			assert.ok(places.every((place, i) => place >= 0 && (i === 0 || place > places[i - 1])), `${JSON.stringify(old)} -> ${JSON.stringify(next)}\n${result.text}`);
			assert.deepStrictEqual(comments(result.text).map(([comment]) => comment).sort(), comments(text).map(([comment]) => comment).sort());
			assert.deepStrictEqual(result.droppedComments, []);
		}
	});

	test('what has changed between two that stay is in its place, and so are its comments', () => {
		const change = (old: unknown[], next: unknown[]) => {
			const { text, droppedComments } = setValue(lined(old), [], next);
			const beside = comments(text).filter(([comment]) => String(comment).startsWith('// beside')).map(([comment, i]) => [Number(String(comment).slice(10)), i]);
			return { beside, dropped: droppedComments.map(({ path }) => path[0]).filter((_, i) => i % 2) };
		};
		// 1, 1 and 0 are the longest part in common. What is between them, and after them, has as many elements as before
		assert.deepStrictEqual(change([0, 1, 'A', 1, 0, 0], [1, 'B', 1, 0, 1]), { beside: [[1, 0], [2, 1], [3, 2], [4, 3], [5, 4]], dropped: [0] });
		// "v" is also at the end, now: its comments go there, and do not stay on what has taken its place
		assert.deepStrictEqual(change(['v', 'N', 'q'], ['w', 'N', 'v', 'v']), { beside: [[1, 1], [0, 2]], dropped: [2] });
		// the two "x" are still there: their comments do not go away to make place for those of 3 and 2
		assert.deepStrictEqual(change([3, 2, null, 'x', 'x', 3, 1], ['x', 1, 'x', null]), { beside: [[3, 0], [6, 1], [4, 2], [2, 3]], dropped: [] });
	});

	test('in a list that is too long to compare each one with each other, only the middle is written again', () => {
		const old = Array.from({ length: 6000 }, (_, i) => i * 7 % 3);
		const next = [...old.slice(0, 2500), 1, 1, 2, 2, 0, 0, 1, ...old.slice(3500)];
		const [before, after] = [withSections(old, 50), setValue(withSections(old, 50), [], next).text];
		const [first, last] = [before.indexOf('// above 2500'), before.indexOf('// above 3501')];
		assert.strictEqual(after.substring(0, first), before.substring(0, first));
		assert.strictEqual(after.slice(last - before.length), before.slice(last - before.length));
	});

	test('no comment is ever in two places, or gone without being declared', () => {
		for (let seed = 1; seed <= rounds(4000); seed++) {
			const random = new Random(seed * 104729);
			const values = [1, 2, 3, 3, 'x', null];
			const old = random.list(7, () => random.pick<unknown>(values));
			const next = random.list(7, () => random.pick<unknown>([...values, 'new']));
			const text = lined(old);
			const result = setValue(text, [], next);
			const left = owners(result.text).map(({ comment }) => comment);
			const dropped = result.droppedComments.map(comment => comment.text);
			const all = [...left, ...dropped];
			assert.strictEqual(new Set(all).size, all.length, `${text}\n${JSON.stringify(next)}\n${result.text}`);
			// how many of the old values are also in the new list, each one counted as many times as it is there
			const rest = [...next];
			const kept = old.filter(value => rest.includes(value) && rest.splice(rest.indexOf(value), 1)).length;
			const isNew = rest.length > 0;
			assert.strictEqual(all.length, isNew ? old.length * 2 : next.length * 2, `${text}\n${JSON.stringify(next)}\n${result.text}`);
			if (old.length !== next.length) {
				assert.ok(left.length >= kept * 2, `${text}\n${JSON.stringify(next)}\n${result.text}`);
			}
		}
	});
});

suite('review: many changes at a time, and texts made on purpose', () => {

	// One set of functions, and not four of them compared: here the time matters.
	const { parse, setValue, insertValue, removeValue } = all;

	// How the values are separated. On one line, each one is far from the start of its line.
	const layouts: [string, string, string, string][] = [
		['on many lines', '\n  ', ',\n  ', '\n'],
		['on one line', '', ', ', ''],
		['with a section above each one', '\n  ', ',\n\n  // section\n\n  ', '\n'],
		['with the comma first', '\n    ', '\n  , ', '\n']
	];

	test('thousands of values change, go away or arrive', () => {
		for (const [layout, start, separator, end] of layouts) {
			const wrap = (open: string, items: string, close: string) => open + start + items + end + close;
			const count = 20_000;
			const list = wrap('[', many(count, i => `"item ${i}" /* ${i} */`, separator), ']');
			const object = wrap('{', many(count, i => `"key ${i}": ${i} /* ${i} */`, separator), '}');
			const nested = wrap('[', many(count, i => `{ "a": ${i}, "b": [1, ${i}] }`, separator), ']');
			const items: string[] = parse(list);
			const pairs: [string, number][] = Object.entries(parse(object));
			const cases: [string, string, unknown][] = [
				['a list is emptied', list, []],
				['an object is emptied', object, {}],
				['every element changes', list, items.map(item => item + '!')],
				['every value changes', object, Object.fromEntries(pairs.map(([key, value]) => [key, value + 1]))],
				['every key changes', object, Object.fromEntries(pairs.map(([key, value]) => ['new ' + key, value]))],
				['one element every two goes away', list, items.filter((_, i) => i % 2)],
				['one key every two goes away', object, Object.fromEntries(pairs.filter((_, i) => i % 2))],
				['one new element every two', list, items.flatMap((item, i) => [item, { i }])],
				['one new key every two', object, Object.fromEntries(pairs.flatMap(([key, value]) => [[key, value], ['new ' + key, [value]]]))],
				['the list is turned around', list, [...items].reverse()],
				['three changes in each object', nested, items.map((_, i) => ({ a: -1, b: [1, i, 2], c: {} }))],
				['every object becomes a number', nested, items.map((_, i) => i)],
				['all the elements are equal, and fewer', wrap('[', many(count, () => '0', separator), ']'), Array.from({ length: count - 5 }, () => 0)],
				['two values that repeat, in another order', wrap('[', many(count, i => String(i % 2), separator), ']'), Array.from({ length: count + 1 }, (_, i) => (i >> 1) % 2)]
			];
			for (const [name, text, value] of cases) {
				quickly(`${name}, ${layout}`, () => assert.deepStrictEqual(parse(setValue(text, [], value).text), value));
			}
		}
	});

	test('what is left between two values that go away one after the other', () => {
		const text = '{\n  "a": 1, // a\n\n  // first\n\n  "b": 2, // b\n\n  // second\n\n  "c": 3 // c\n\n  // last\n}';
		assert.strictEqual(setValue(text, [], {}).text, '{\n  // first\n\n  // second\n\n  // last\n}');
		assert.strictEqual(setValue(text, [], { a: 1 }).text, '{\n  "a": 1 // a\n\n  // first\n\n  // second\n\n  // last\n}');
		assert.strictEqual(setValue(text, [], { c: 3 }).text, '{\n  // first\n\n  // second\n\n  "c": 3 // c\n\n  // last\n}');
		// the last comment of nobody is right before the bracket
		assert.strictEqual(setValue('{ "a": 1,\n\n// first\n\n"b": 2, "c": 3 }', [], { a: 1 }).text, '{ "a": 1\n\n// first\n\n}');
		assert.strictEqual(setValue('[1,\n\n// first\n\n2, 3 ]', [], [1, 4]).text, '[1,\n\n// first\n\n4 ]');
	});

	test('objects inside a long list', () => {
		const text = `{\n  "rules": [\n${many(5000, i => `    // rule ${i}\n    { "from": "/${i}", "to": "/new/${i}", "on": [true, false] }`, ',\n')}\n  ]\n}`;
		const value = parse(text);
		value.rules.forEach((rule: any) => { rule.on[1] = true; rule.type = 301; delete rule.to; });
		quickly('three changes for each of 5000', () => {
			const result = setValue(text, [], value);
			assert.deepStrictEqual(parse(result.text), value);
			assert.strictEqual(owners(result.text).length, 5000);
		});
	});

	test('a long run of anything, in any place', () => {
		// Each place where something can be written, in a small text that has a bit of everything.
		const parts = ['', '{', '"a"', ':', '1', ',', '// x\n', '"b"', ':', '[', '1', ',', '2', ']', ',', '\n', '"c"', ':', '{', '}', '}', ''];
		const runs: [string, string][] = [
			['spaces', ' '.repeat(100_000)], ['line breaks', '\n'.repeat(100_000)], ['Windows line breaks', '\r\n'.repeat(50_000)],
			['spaces and a line break', '\t'.repeat(100_000) + '\n'], ['lines of spaces', '   \n'.repeat(30_000)], ['comments', '/**/'.repeat(30_000)],
			['comments, one for each line', '// x\n'.repeat(30_000)], ['a long comment', `/*${'*'.repeat(100_000)}*/`], ['comments that go on', '/*\n*/ '.repeat(20_000)]
		];
		for (const [name, run] of runs) {
			for (let i = 1; i < parts.length; i++) {
				const text = parts.slice(0, i).join('') + run + parts.slice(i).join('');
				const where = `${name}, after ${JSON.stringify(parts.slice(0, i).join('').slice(-12))}`;
				const cases: [string, () => string, unknown][] = [
					['remove a', () => removeValue(text, ['a']).text, { b: [1, 2], c: {} }],
					['remove b.1', () => removeValue(text, ['b', 1]).text, { a: 1, b: [1], c: {} }],
					['remove c', () => removeValue(text, ['c']).text, { a: 1, b: [1, 2] }],
					['add c.x', () => setValue(text, ['c', 'x'], 1).text, { a: 1, b: [1, 2], c: { x: 1 } }],
					['add before b', () => insertValue(text, ['x'], 1, { before: 'b' }).text, { a: 1, x: 1, b: [1, 2], c: {} }],
					['all of it', () => setValue(text, [], { c: 1, a: [3] }).text, { c: 1, a: [3] }],
					['modify', () => applyEdits(text, modify(text, ['a'], undefined, FORMATTING)), { b: [1, 2], c: {} }]
				];
				for (const [what, act, expected] of cases) {
					quickly(`${what} with ${where}`, () => assert.deepStrictEqual(parse(act()), expected), 2000);
				}
			}
		}
	});

	test('format and modify after many comments, or with many errors', () => {
		const comments = '{}' + '/*\n*/ '.repeat(20_000);
		quickly('a range after comments that go on', () => format(comments, { offset: comments.length - 1, length: 1 }, FORMATTING.formattingOptions));
		const errors = `[${'[tru],'.repeat(40_000)}1]`;
		quickly('a text with 40,000 errors', () => assert.ok(applyEdits(errors, modify(errors, [-1], 1, {})).endsWith('[tru],1,1]')));
		const blocks = '/**/'.repeat(100_000) + '{"a":1}';
		quickly('as many changes to the blanks as there are comments', () => modify(blocks, ['a'], 2, { formattingOptions: { ...FORMATTING.formattingOptions, eol: '\n' } }));
		const words = `[${many(100_000, () => 'foo', ' ')}`;
		quickly('words that are not keys', () => format(words, undefined, FORMATTING.formattingOptions));
	});

	test('a word, and then comments: the time does not double with each of them', () => {
		// The formatter looks after each word for a colon, to know if it is a key. With 28 comments it took seconds, and with 40 hours.
		for (const comment of ['/**/', '/* */ ', '//\n', '// // //\n', '/*/**/', '/\n', ' \n']) {
			for (const word of ['foo', 'true', 'null']) {
				for (const [start, end] of [['[', ']'], ['{', '}'], ['{', ': 1}'], ['{"a": ', '}'], ['', '']]) {
					const text = start + word + comment.repeat(28) + '\n' + end;
					quickly(JSON.stringify(text), () => {
						const blanks = (some: string) => some.replace(/\s/g, '');
						assert.strictEqual(blanks(applyEdits(text, format(text, undefined, FORMATTING.formattingOptions))), blanks(text));
						try {
							modify(text, [start.startsWith('{') ? 'z' : 0], 1, FORMATTING);
						} catch (error) {
							assert.match(String(error), /Can not add/); // there is a word, where the object should be
						}
						getLocation(text, text.length - 1);
						stripComments(text);
						parseTolerantly(text, [], { allowUnquotedKeys: true });
					}, 1000);
				}
			}
		}
	});

	test('arrays and comments by the hundred thousand', () => {
		const numbers = `[${many(200_000, () => '1')}]`;
		quickly('insertValue', () => assert.strictEqual(insertValue(numbers, [-1], 2).text.length, numbers.length + 2));
		quickly('setValue', () => assert.strictEqual(setValue(numbers, [5], 2).text.length, numbers.length));
		quickly('removeValue', () => assert.strictEqual(removeValue(numbers, [5]).text.length, numbers.length - 2));
		quickly('modify', () => assert.strictEqual(modify(numbers, [-1], 2, {}).length, 1));
		quickly('a new value', () => assert.strictEqual(parse(setValue('{}', ['a'], parse(numbers)).text).a.length, 200_000));
		quickly('comments that are dropped', () => assert.strictEqual(setValue(`{"a": [${'/**/'.repeat(200_000)}1]}`, ['a'], 1).droppedComments.length, 200_000));
	});
});

suite('review: numbers that JavaScript cannot hold', () => {

	test('one that is too big is not null', () => {
		assert.deepStrictEqual(setValue('{ "a": 1e999 }', ['a'], null), { text: '{ "a": null }', changed: true, droppedComments: [] });
		assert.strictEqual(setValue('{ "a": null, "b": 1e999 }', [], { a: 1, b: null }).text, '{ "a": 1, "b": null }');
		assert.strictEqual(setValue('[\n  1e999, // inf\n  null, // nil\n  3\n]', [], [null, 3]).text, '[\n  null, // nil\n  3\n]');
		assert.strictEqual(setValue('[1e999, -1e999]', [], [1, 2]).text, '[1, 2]');
	});

	test('it stays as it is written, as long as nobody changes it', () => {
		const text = '{ "big": 1e999, "small": -1e999, "list": [1e999, 2], "long": 12345678901234567890, "n": 1 }';
		assert.strictEqual(setValue(text, [], { ...parse(text), n: 2 }).text, text.replace('"n": 1', '"n": 2'));
		assert.strictEqual(setValue(text, ['big'], Infinity).changed, false);
		assert.strictEqual(setValue(text, ['list'], [Infinity, 3]).text, text.replace('2]', '3]'));
		assert.strictEqual(removeValue(text, ['small']).text, text.replace(' "small": -1e999,', ''));
		assert.strictEqual(renameKey(text, ['big'], 'huge').text, text.replace('big', 'huge'));
	});

	test('but nobody can write it', () => {
		for (const value of [Infinity, -Infinity, [Infinity], { a: { b: -Infinity } }]) {
			for (const run of [() => setValue('{ "a": 1 }', ['a'], value), () => setValue('{}', ['a'], value), () => insertValue('[]', [0], value), () => setValue('1', [], value)]) {
				assert.throws(run, { name: 'TypeError', code: 'InvalidValue', message: /^JSON cannot write this value: -?Infinity$/ });
			}
		}
		assert.throws(() => setValue('{ "a": 1e999 }', ['a'], NaN), { code: 'InvalidValue' });
	});
});

suite('review: commas at the start of the line', () => {

	// The comparison with the model has them too. These are the cases one can read.
	const text = [
		'{',
		'    "first": 1',
		'  , "second": { "a": 1 }  // beside',
		'    // about the third',
		'  , "third": 3',
		'',
		'    // SECTION',
		'',
		'  , "fourth": null',
		'}'
	].join('\n');
	const without = (...lines: number[]) => text.split('\n').filter((_, i) => !lines.includes(i)).join('\n');

	test('each value goes away with its comma and its comments, and with no other', () => {
		assert.strictEqual(removeValue(text, ['first']).text, without(1).replace('  , "second"', '    "second"'));
		assert.strictEqual(removeValue(text, ['second']).text, without(2));
		assert.strictEqual(removeValue(text, ['third']).text, without(3, 4));
		assert.strictEqual(removeValue(text, ['fourth']).text, without(7, 8));
	});

	test('a new one is written in the same way', () => {
		assert.strictEqual(setValue(text, ['z'], 9).text, text.replace('null\n', 'null\n  , "z": 9\n'));
		assert.strictEqual(insertValue(text, ['z'], 9, { after: 'first' }).text, text.replace('1\n', '1\n  , "z": 9\n'));
		assert.strictEqual(insertValue(text, ['z'], 9, { before: 'first' }).text, text.replace('    "first": 1', '    "z": 9\n  , "first": 1'));
		assert.strictEqual(insertValue(text, ['z'], 9, { before: 'third' }).text, text.replace('    // about the third', '  , "z": 9\n    // about the third'));
		assert.strictEqual(insertValue(text, ['z'], 9, { before: 'fourth' }).text, text.replace('  , "fourth"', '  , "z": 9\n  , "fourth"'));
		assert.strictEqual(setValue(text, ['fourth'], { a: [1] }).text, text.replace('null', '{\n        "a": [\n            1\n        ]\n    }'));
	});

	test('elements that change place, and take their comments', () => {
		const list = '[\n    "a" // A\n    // about b\n  , "b"\n  , "c" // C\n]';
		assert.strictEqual(setValue(list, [], ['b', 'a', 'c']).text, '[\n    // about b\n    "b"\n  , "a" // A\n  , "c" // C\n]');
		assert.strictEqual(setValue(list, [], ['c', 'a', 'b']).text, '[\n    "c" // C\n  , "a" // A\n    // about b\n  , "b"\n]');
		// a comment between the comma and the value
		const between = '[\n    1\n  , /* two */ 2\n  , // three\n    3\n]';
		assert.deepStrictEqual(setValue(between, [], [2, 1, 3]), { text: '[\n    /* two */ 2\n  , 1\n  , // three\n    3\n]', changed: true, droppedComments: [] });
		assert.deepStrictEqual(setValue(between, [], [1, 3, 2]), { text: '[\n    1\n    // three\n  , 3\n  , /* two */ 2\n]', changed: true, droppedComments: [] });
		assert.deepStrictEqual(owners(setValue(between, [], [3, 2, 1]).text).map(({ path }) => path), [[0], [1]]);
	});

	test('a comment between a value and the comma on the next line is of who is close to it', () => {
		const mixed = '[\n  1 // one\n  /* two */ , 2\n\n  // nobody\n\n  , 3\n]';
		assert.deepStrictEqual(owners(mixed).map(({ path }) => path), [[0], [1], [{ free: true }]]);
		assert.strictEqual(removeValue(mixed, [0]).text, '[\n  /* two */ 2\n\n  // nobody\n\n  , 3\n]');
		assert.strictEqual(removeValue(mixed, [1]).text, '[\n  1 // one\n\n  // nobody\n\n  , 3\n]');
		assert.strictEqual(removeValue(mixed, [2]).text, '[\n  1 // one\n  /* two */ , 2\n\n  // nobody\n]');
	});

	test('the last comma, alone on its line', () => {
		const alone = '[\n  1,\n  2 // two\n  // tail\n  ,\n]';
		assert.deepStrictEqual(read(removeValue(alone, [1]).text), [1]);
		assert.ok(removeValue(alone, [1]).text.includes('// tail') && !removeValue(alone, [1]).text.includes('// two'));
		assert.deepStrictEqual(read(insertValue(alone, [-1], 3).text), [1, 2, 3]);
		assert.strictEqual(setValue(alone, [0], 5).text, alone.replace('1', '5'));
	});
});

suite('review: errors that a program can tell apart', () => {

	const cases: [string, string, () => unknown][] = [
		['InvalidText', 'TypeError', () => parse(Buffer.from('{}') as any)],
		['InvalidText', 'TypeError', () => setValue(Buffer.from('{}') as any, ['a'], 1)],
		['InvalidText', 'TypeError', () => insertValue(undefined as any, ['a'], 1)],
		['InvalidText', 'TypeError', () => removeValue(null as any, ['a'])],
		['InvalidText', 'TypeError', () => renameKey({} as any, ['a'], 'b')],
		['InvalidText', 'TypeError', () => parse(Object.create(null))],
		['InvalidPath', 'TypeError', () => setValue('{}', 'a' as any, 1)],
		['InvalidPath', 'TypeError', () => setValue('[1]', [-1], 1)],
		['InvalidPath', 'TypeError', () => removeValue('{}', [])],
		['InvalidPath', 'TypeError', () => renameKey('[1]', [0], 'a')],
		['InvalidPath', 'TypeError', () => insertValue('{}', [1.5], 1)],
		['InvalidValue', 'TypeError', () => setValue('{}', ['a'], undefined)],
		['InvalidValue', 'TypeError', () => insertValue('[]', [0], () => 1)],
		['InvalidValue', 'TypeError', () => renameKey('{"a":1}', ['a'], 5 as any)],
		['InvalidOptions', 'TypeError', () => setValue('{"a":1}', ['b'], 1, { before: 'a', after: 'a' } as any)],
		['InvalidOptions', 'TypeError', () => insertValue('[1]', [0], 1, { after: 'a' })],
		['InvalidOptions', 'TypeError', () => setValue('{"a":1}', ['b'], 1, { berfore: 'a' } as any)],
		['InvalidOptions', 'TypeError', () => insertValue('{"a":1}', ['b'], 1, { after: 0 } as any)],
		['InvalidOptions', 'TypeError', () => (parse as any)('{}', [])],
		['PathNotFound', 'Error', () => insertValue('{}', ['a', 'b'], 1)],
		['PathNotFound', 'Error', () => setValue('{}', ['a'], 1, { after: 'z' })],
		['NotAContainer', 'Error', () => setValue('{"a":1}', ['a', 'b'], 1)],
		['NotAContainer', 'Error', () => setValue('{}', [0], 1)],
		['NotAContainer', 'Error', () => insertValue('[]', ['a'], 1)],
		['IndexOutOfRange', 'RangeError', () => setValue('[1]', [2], 1)],
		['IndexOutOfRange', 'RangeError', () => insertValue('[1]', [2], 1)],
		['IndexOutOfRange', 'RangeError', () => setValue('{}', ['a', 1], 1)],
		['KeyExists', 'Error', () => insertValue('{"a":1}', ['a'], 1)],
		['KeyExists', 'Error', () => renameKey('{"a":1,"b":2}', ['a'], 'b')],
		['DuplicateKey', 'Error', () => setValue('{"a":1,"a":2}', ['a'], 1)],
		['DuplicateKey', 'Error', () => setValue('{"a":1,"a":2}', [], { a: 3 })],
		['DuplicateKey', 'Error', () => setValue('{"a":1,"a":2}', [], {})],
		['DuplicateKey', 'Error', () => removeValue('{"a":{"b":1,"b":2}}', ['a', 'b'])],
		['DuplicateKey', 'Error', () => renameKey('{"a":1,"a":2}', ['a'], 'b')],
		['DuplicateKey', 'Error', () => insertValue('{"a":1,"a":2}', ['b'], 1, { after: 'a' })],
		['ValueExpected', 'SyntaxError', () => setValue('{"a":}', ['b'], 1)],
		['TooDeep', 'SyntaxError', () => removeValue('['.repeat(1001), [0])]
	];

	test('each one has its code and its type', () => {
		for (const [code, name, run] of cases) {
			assert.throws(run, (error: JsoncEditError) => {
				assert.deepStrictEqual([error.code, error.name, error instanceof Error, error.message.length > 10], [code, name, true, true], String(run));
				return true;
			});
		}
	});

	test('the same broken text gives the same error to everybody, and in the same place', () => {
		const deep = '['.repeat(1001);
		for (const text of ['{ "a": }', '{\n  "a": 1\n  "b": 2\n}', '{ "a": 1, }', '{ a: 1 }', '', deep]) {
			for (const start of ['', '\uFEFF', '\n']) {
				for (const jsonc of [extend(), all]) {
					const [first, ...others] = [
						() => jsonc.parse(start + text), () => jsonc.setValue(start + text, ['z'], 1), () => jsonc.insertValue(start + text, ['z'], 1),
						() => jsonc.removeValue(start + text, ['z']), () => jsonc.renameKey(start + text, ['z'], 'y')
					].map(run => {
						try {
							run();
							return 'nothing';
						} catch (error) {
							const { name, message, code, offset, line, column } = error as JsoncSyntaxError;
							return name === 'SyntaxError' ? { name, message, code, offset, line, column } : 'nothing';
						}
					});
					for (const other of others) {
						assert.deepStrictEqual(other, first, JSON.stringify(start + text).substring(0, 40));
					}
					if (typeof first === 'object' && text !== deep) {
						const { line, column, offset } = first; // what is counted in two ways must be the same place
						const before = (start + text).substring(0, offset).replace('\uFEFF', '').split('\n');
						assert.deepStrictEqual([before.length, before[before.length - 1].length + 1], [line, column]);
					}
				}
			}
		}
	});

	test('bytes instead of a text: it says what to do', () => {
		assert.throws(() => parse(Buffer.from('{}') as any), { message: 'The text must be a string, not Buffer: a file must be read with its encoding, "utf8"' });
		assert.throws(() => parse(undefined as any), { message: 'The text must be a string, not undefined' });
		assert.throws(() => setValue(5 as any, ['a'], 1), { message: 'The text must be a string, not 5' });
	});

	test('whatever is given, there is no error without a code', () => {
		const texts: any[] = [undefined, 0, Buffer.from('{}'),'{}', '[]', '1', '{"a":{"b":[1,2]},"c":null}', '[[1],{"a":1}]', '{"a":1,"a":2}', '{"a":', '', '﻿{"a":1}'];
		const paths: any[] = [[], ['a'], ['a', 'b'], ['a', 'b', 0], ['a', 'b', 9], [0], [0, 0], [5], [-1], ['a', -1], [''], ['__proto__'], ['constructor', 'prototype'], [null], 'a', undefined, {}];
		const values: any[] = [1, null, undefined, NaN, {}, [], { a: [undefined] }, Symbol('x'), BigInt(1), new Date(NaN), new Map(), 'x', Object.create(null)];
		const options: any[] = [undefined, {}, { before: 'a' }, { after: 'c' }, { before: 1 }, { x: 1 }, { before: undefined }];
		const random = new Random(3);
		for (let i = 0; i < rounds(20_000); i++) {
			const [text, path, value, option] = [random.pick(texts), random.pick(paths), random.pick(values), random.pick(options)];
			const run = random.pick([() => setValue(text, path, value, option), () => insertValue(text, path, value, option), () => removeValue(text, path), () => renameKey(text, path, value)]);
			try {
				const result = run();
				read(result.text);
			} catch (error) {
				const { code } = error as JsoncEditError;
				assert.ok(typeof code === 'string' && code !== 'InternalError', `${run} with ${text}, ${JSON.stringify(path)}, ${typeof value}: ${(error as Error).stack}`);
			}
		}
	});
});

suite('review: how deep a text can be', () => {

	const arrays = (levels: number, inside = '') => '['.repeat(levels) + inside + ']'.repeat(levels);
	const objects = (levels: number, inside = '{}') => '{"a":'.repeat(levels - 1) + inside + '}'.repeat(levels - 1);
	const path = (levels: number, segment: string | number) => Array.from({ length: levels }, () => segment);

	test('a thousand levels are read and changed, one more is refused by name', () => {
		for (const [text, segment] of [[arrays(1000), 0], [objects(1000), 'a']] as [string, string | number][]) {
			assert.ok(parse(text));
			const where = path(999, segment);
			const added = setValue(text, [...where, segment], 1).text;
			assert.strictEqual(removeValue(added, [...where, segment]).text, text);
			const value = parse(added);
			assert.strictEqual(setValue(text, [], value).text, added);              // the whole document, down to the last level
			assert.throws(() => setValue(text, [...where, segment], []), { code: 'InvalidValue', message: /more than 1000 levels/ });
		}
		for (const text of [arrays(1001), objects(1001), '{"x": 1, "y": ' + arrays(1000) + '}', '['.repeat(1_000_000), '[{"a":'.repeat(100_000)]) {
			for (const run of [() => parse(text), () => setValue(text, ['a'], 1), () => removeValue(text, [0])]) {
				assert.throws(run, { name: 'SyntaxError', code: 'TooDeep', message: /^More than 1000 levels, one inside the other, at line 1, column \d+$/ });
			}
		}
	});

	test('many brackets are not many levels', () => {
		assert.strictEqual(parse(`[${many(5000, () => '[]')}]`).length, 5000);
		assert.strictEqual(parse(`["${'['.repeat(5000)}" /* ${'{'.repeat(5000)} */]`)[0].length, 5000);
	});

	test('values and paths too', () => {
		let value: any = 1;
		for (let i = 0; i < 1000; i++) {
			value = i % 2 ? [value] : { a: value };
		}
		assert.ok(setValue('0', [], value).changed);
		for (const run of [() => setValue('0', [], [value]), () => setValue('{}', ['b'], value), () => insertValue('[]', [0], value), () => setValue('{}', path(1001, 'a'), 1)]) {
			assert.throws(run, { name: 'TypeError', code: 'InvalidValue' });
		}
	});
});

suite('review: keys without quotes, in all the functions', () => {

	const quoted = '{"port": 1,"list": [{"id": 1},{"id": 2}],"true": {"null": null},"a-b": 2}';
	const bare = quoted.replace(/"(port|list|id|true|null)"/g, '$1');

	test('modify, format and getLocation see the same text, with quotes and without', () => {
		assert.deepStrictEqual(parse(bare), JSON.parse(quoted));
		const spell = (text: string) => text.replace(/"(port|list|id|true|null)"(?=:)/g, '$1');
		const paths: [JSONPath, unknown][] = [[['port'], 2], [['port'], undefined], [['new'], 1], [['list', 0], undefined], [['list', -1], 3], [['list', 1, 'id'], 5],
			[['list', 1, 'x'], 5], [['true', 'null'], undefined], [['true'], undefined], [['a-b'], undefined], [['nothing', 'here'], undefined]];
		for (const options of [{}, FORMATTING]) {
			for (const [path, value] of paths) {
				const [a, b] = [quoted, bare].map(text => applyEdits(text, modify(text, path, value, options)));
				assert.strictEqual(b, spell(a), JSON.stringify([path, value]));
				assert.ok(parse(b));
			}
		}
		for (const options of [{ tabSize: 2, insertSpaces: true }, { tabSize: 4, insertSpaces: false, keepLines: true }]) {
			assert.strictEqual(applyEdits(bare, format(bare, undefined, options)), spell(applyEdits(quoted, format(quoted, undefined, options))));
		}
		for (const word of [': 1', 'null}', '2}]', ': 2}', '{"id": 2', '-b']) {
			const [a, b] = [getLocation(quoted, quoted.indexOf(word)), getLocation(bare, bare.indexOf(spell(word)))];
			assert.deepStrictEqual([b.path, b.isAtPropertyKey], [a.path, a.isAtPropertyKey], word);
		}
	});

	test('whatever there is between the key and the colon', () => {
		for (const word of ['foo', 'true', 'false', 'null']) {
			for (const between of ['', ' ', '\n', ' /* c */ ', ' // c\n', '\n\n']) {
				for (const options of [{ tabSize: 2, insertSpaces: true }, { tabSize: 2, insertSpaces: true, keepLines: true }]) {
					const [a, b] = [`"${word}"`, word].map(key => `{"x":[1],${key}${between}:1,${key}2${between}:{}}`.replace(`${key}2`, key.startsWith('"') ? `"${word}2"` : `${word}2`));
					const [quotedResult, bareResult] = [a, b].map(text => applyEdits(text, format(text, undefined, options)));
					assert.strictEqual(bareResult, quotedResult.replace(/"(\w+)"(?!x)/g, (all, key) => key === 'x' ? all : key), JSON.stringify(b));
				}
			}
		}
	});

	test('parse, parseTree and visit still need to be told', () => {
		assert.deepStrictEqual(parseTolerantly('{ a: 1 }'), {});
		assert.deepStrictEqual(parseTolerantly('{ a: 1 }', [], { allowUnquotedKeys: true }), { a: 1 });
		assert.deepStrictEqual(parseTree('{ a: 1 }')!.children, []);
	});

	test('a word that is not a key is still an error for the formatter', () => {
		const text = '{"a":foo,"b":1}';
		assert.strictEqual(stripComments(applyEdits(text, format(text, undefined, { tabSize: 2, insertSpaces: true }))).replace(/\s/g, ''), text);
	});
});

suite('review: what disappears is declared', () => {

	const text = '{\n  // about a\n  "a": { // in a\n    "x": 1 // x\n  }, // beside a\n  "b": 2 // beside b\n}';

	test('in an object too, when something new appears: it may be a new name', () => {
		const { droppedComments } = setValue(text, [], { a2: { x: 1 }, b: 2 });
		assert.deepStrictEqual(droppedComments, [
			{ path: ['a'], text: '// about a' }, { path: ['a'], text: '// in a' }, { path: ['a', 'x'], text: '// x' }, { path: ['a'], text: '// beside a' }
		]);
		assert.deepStrictEqual(setValue(`[${text}]`, [0], { b: 3, c: 1 }).droppedComments.map(({ path }) => path[0]), [0, 0, 0, 0]);
	});

	test('not when it is only removed', () => {
		assert.deepStrictEqual(setValue(text, [], { b: 2 }).droppedComments, []);
		assert.deepStrictEqual(setValue(text, [], { b: 3 }).droppedComments, []);
		assert.deepStrictEqual(removeValue(text, ['a']).droppedComments, []);
	});

	test('each with the path of what it was about, in the order of the text', () => {
		const result = setValue(`{ "k": ${text} }`, ['k'], 5);
		assert.deepStrictEqual(result.droppedComments, [
			{ path: ['k', 'a'], text: '// about a' }, { path: ['k', 'a'], text: '// in a' }, { path: ['k', 'a', 'x'], text: '// x' },
			{ path: ['k', 'a'], text: '// beside a' }, { path: ['k', 'b'], text: '// beside b' }
		]);
		const list = '[ /* list */\n  [1 /* one */, [2 /* two */]],\n\n  // nobody\n\n  3 // three\n]';
		assert.deepStrictEqual(setValue(list, [], {}).droppedComments, [
			{ path: [], text: '/* list */' }, { path: [0, 0], text: '/* one */' }, { path: [0, 1, 0], text: '/* two */' }, { path: [], text: '// nobody' }, { path: [1], text: '// three' }
		]);
	});
});

suite('review: the smaller ones', () => {

	test('an option that is undefined is as if it was not there', () => {
		assert.strictEqual(setValue('{"a":1}', ['b'], 2, { before: undefined }).text, '{"a":1,"b":2}');
		assert.strictEqual(setValue('{"a":1}', ['b'], 2, { before: 'a', after: undefined }).text, '{"b":2,"a":1}');
	});

	test('no line gets blanks at its end', () => {
		assert.strictEqual(removeValue('[\n  1, // one\n  2 \n]', [1]).text, '[\n  1 // one\n]');
		assert.strictEqual(removeValue('[1, 2 \n]', [1]).text, '[1\n]');
		assert.strictEqual(removeValue('{\n  "a": 1,\t\n  "b": 2,  \n  "c": 3\n}', ['b']).text, '{\n  "a": 1,\t\n  "c": 3\n}');
		const ending = (text: string) => text.split('\n').filter(line => /\S[ \t]+$/.test(line)).length;
		for (let seed = 1; seed <= rounds(3000); seed++) {
			const random = new Random(seed * 15485863);
			const keys = ['a', 'b', 'c', 'd'].slice(0, 1 + random.below(4));
			const blank = () => random.pick(['', '', ' ', '  \t']);
			const text = `{${blank()}\n${keys.map((key, i) => `  "${key}": ${i}${blank()}${i < keys.length - 1 ? ',' : ''}${random.pick(['', ' // x', ' /* x */'])}${blank()}`).join('\n')}\n}`;
			const key = random.pick(keys);
			for (const result of [removeValue(text, [key]), setValue(text, [key], 9), insertValue(text, ['z'], 1, { after: key }), insertValue(text, ['z'], 1, { before: key })]) {
				assert.ok(ending(result.text) <= ending(text), `${JSON.stringify(text)}\n${JSON.stringify(result.text)}`);
			}
		}
	});

	test('a value of another type stays on one line, if the old one was there', () => {
		const cases: [string, JSONPath, unknown, string][] = [
			['{"a":1,"b":[2]}', [], [1, 2], '[1,2]'],
			['[1, 2]', [], { a: 1 }, '{ "a": 1 }'],
			['{\n  "a": [1, 2]\n}', ['a'], { b: [3] }, '{\n  "a": { "b": [3] }\n}'],
			['{\n  "a": { "b": 1 }\n}', ['a'], [1, [2]], '{\n  "a": [1, [2]]\n}'],
			['{\n  "a": 1\n}', ['a'], [1], '{\n  "a": [\n    1\n  ]\n}'],
			['{\n  "a": {}\n}', ['a'], [1], '{\n  "a": [\n    1\n  ]\n}'],
			['{\n  "a": [\n    1\n  ]\n}', ['a'], { b: 1 }, '{\n  "a": {\n    "b": 1\n  }\n}'],
			['{ "a": 1 }', ['a'], [1], '{ "a": [1] }'],
			['1', [], [1], '[\n  1\n]']
		];
		for (const [text, path, value, expected] of cases) {
			assert.strictEqual(setValue(text, path, value).text, expected);
		}
	});

	test('modify never writes undefined', () => {
		for (const text of ['[1]', '[]', '[1, 2]', '{"a":[1]}']) {
			for (const path of [[-1], [0], [5], ['a', -1], ['a', 0], ['b']] as JSONPath[]) {
				let after = text;
				try {
					after = applyEdits(text, modify(text, path, undefined, {}));
				} catch (error) {
					assert.match(String(error), /^Error: Can not (add|remove)/);
				}
				assert.ok(read(after) !== undefined, `${text} ${JSON.stringify(path)} ${after}`);
			}
		}
		assert.throws(() => modify('[1]', [-1], undefined, {}), /Can not remove Array index -1/);
		// there was only one element, and it went away whatever the index was
		assert.throws(() => modify('[1]', [5], undefined, {}), /Can not remove Array index 5/);
	});

	test('paths can be constants', () => {
		const path = ['a', 0] as const;
		assert.strictEqual(setValue('{ "a": [1] }', path, 2).text, '{ "a": [2] }');
		assert.strictEqual(removeValue('{ "a": [1] }', path).text, '{ "a": [] }');
		assert.strictEqual(insertValue('{ "a": [1] }', path, 0).text, '{ "a": [0, 1] }');
		assert.strictEqual(renameKey('{ "a": [1] }', ['a'] as const, 'b').text, '{ "b": [1] }');
	});

	test('the order of the keys in a new value does not count', () => {
		const text = '{ "a": 1, "b": { "c": 1, "d": 2 } }';
		assert.strictEqual(setValue(text, [], { b: { d: 2, c: 1 }, a: 1 }).changed, false);
		assert.strictEqual(setValue(text, [], { b: { d: 3, c: 1 }, a: 1 }).text, text.replace('2', '3'));
		// what is new at the end goes at the end: JavaScript has its own order for the keys that are numbers
		const roles = '{ "root": 1, "10": 2, "2": 3 }';
		assert.strictEqual(setValue(roles, [], { ...JSON.parse(roles), new: 4 }).text, '{ "root": 1, "10": 2, "2": 3, "new": 4 }');
		assert.strictEqual(setValue(roles, [], { ...JSON.parse(roles), new: 4 }).text, setValue(roles, ['new'], 4).text);
		assert.strictEqual(setValue(roles, [], { new: 4, root: 1 }).text, '{ "new": 4, "root": 1 }');
		assert.strictEqual(setValue(roles, [], { root: 1, new: 4, 2: 3 }).text, '{ "root": 1, "2": 3, "new": 4 }');
	});
});

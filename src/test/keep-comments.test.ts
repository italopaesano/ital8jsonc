/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { DroppedComment, EditedText, insertValue, parseStrict, removeValue, renameKey, setValue } from '../main.js';
import { edited } from '../impl/keep-comments.js';

/** The lines of a text, without the indentation they have in this file. */
function lines(strings: TemplateStringsArray): string {
	const all = strings.raw[0].split('\n').slice(1, -1);
	const indent = /^\t*/.exec(all[0])![0].length;
	return all.map(line => line.substring(indent)).join('\n');
}

function gives(result: EditedText, text: string, droppedComments: DroppedComment[] = []): void {
	assert.strictEqual(result.text, text);
	assert.deepStrictEqual(result.droppedComments, droppedComments);
	assert.strictEqual(result.changed, true);
}

function changesNothing(result: EditedText, text: string): void {
	assert.deepStrictEqual(result, { text, changed: false, droppedComments: [] });
}

suite('the rules about comments', () => {

	const text = lines`
		{
		  // SECTION: the server

		  // The port.
		  // Below 1024 it needs root.
		  "port": 8080, // default port
		  "host": { // about the host
		    "name": "localhost",
		    /* on every
		       interface */
		    "any": false
		  }
		}
	`;

	test('1. the comments right above a key are its own', () => {
		gives(removeValue(text, ['port']), lines`
			{
			  // SECTION: the server

			  "host": { // about the host
			    "name": "localhost",
			    /* on every
			       interface */
			    "any": false
			  }
			}
		`);
		gives(insertValue(text, ['first'], 1, { before: 'port' }), lines`
			{
			  // SECTION: the server

			  "first": 1,
			  // The port.
			  // Below 1024 it needs root.
			  "port": 8080, // default port
			  "host": { // about the host
			    "name": "localhost",
			    /* on every
			       interface */
			    "any": false
			  }
			}
		`);
	});

	test('1. also when it is a block on several lines', () => {
		gives(removeValue(text, ['host', 'any']), lines`
			{
			  // SECTION: the server

			  // The port.
			  // Below 1024 it needs root.
			  "port": 8080, // default port
			  "host": { // about the host
			    "name": "localhost"
			  }
			}
		`);
	});

	test('2. the comment beside a value is its own (jsonc-parser issue 125)', () => {
		gives(setValue('{\n  "host": "localhost",\n  "port": 8080 // default port\n}', ['debug'], true),
			'{\n  "host": "localhost",\n  "port": 8080, // default port\n  "debug": true\n}');
		gives(removeValue('{\n  "a": 1, // keep me\n  "b": 2\n}', ['b']), '{\n  "a": 1 // keep me\n}');
		gives(removeValue('{\n  "a": 1,\n  "b": 2 // bye\n}', ['b']), '{\n  "a": 1\n}');
	});

	test('2. between two values on the same line, the comma decides', () => {
		const inline = '[1 /* one */, /* two */ 2]';
		gives(removeValue(inline, [0]), '[/* two */ 2]');
		gives(removeValue(inline, [1]), '[1 /* one */]');
		gives(insertValue('[1 /* one */]', [-1], 2), '[1 /* one */, 2]');
		gives(insertValue('[1, /* one */]', [-1], 2), '[1 /* one */, 2,]');
	});

	test('3. an empty line separates: the comments above it are of nobody, and stay', () => {
		gives(removeValue('{\n  "a": 1,\n\n  // SECTION\n\n  // about b\n  "b": 2,\n  "c": 3\n}', ['b']),
			'{\n  "a": 1,\n\n  // SECTION\n\n  "c": 3\n}');
		gives(removeValue('{\n  // SECTION\n\n  "a": 1\n}', ['a']), '{\n  // SECTION\n}');
	});

	test('3. what is written below the last value stays there', () => {
		const tail = '{\n  "a": 1\n  // "old": 2\n}';
		gives(setValue(tail, ['b'], 2), '{\n  "a": 1,\n  "b": 2\n  // "old": 2\n}');
		gives(removeValue(tail, ['a']), '{\n  // "old": 2\n}');
		gives(setValue('{\n  // "old": 2\n}', ['b'], 2), '{\n  "b": 2\n  // "old": 2\n}');
	});

	test('4. the comment beside the bracket is of the object', () => {
		gives(insertValue(text, ['host', 'first'], 1, { before: 'name' }), text.replace('    "name"', '    "first": 1,\n    "name"'));
		gives(removeValue('{ // all\n  "a": 1\n}', ['a']), '{ // all\n}');
		gives(setValue('{ /* none */ }', ['a'], 1), '{ /* none */\n  "a": 1\n}');
	});

	test('5. the same holds for the elements of an array', () => {
		const list = lines`
			[
			  // about a
			  "a", // a, too
			  "b",
			  "c" // about c
			]
		`;
		gives(removeValue(list, [0]), '[\n  "b",\n  "c" // about c\n]');
		gives(removeValue(list, [2]), '[\n  // about a\n  "a", // a, too\n  "b"\n]');
		gives(insertValue(list, [0], 'z'), '[\n  "z",\n  // about a\n  "a", // a, too\n  "b",\n  "c" // about c\n]');
		gives(insertValue(list, [-1], 'z'), '[\n  // about a\n  "a", // a, too\n  "b",\n  "c", // about c\n  "z"\n]');
	});

	test('5. an element that changes place takes its comments along', () => {
		gives(setValue('[\n  // about a\n  "a", // a, too\n  "b",\n  "c" // about c\n]', [], ['c', 'b', 'a']),
			'[\n  "c", // about c\n  "b",\n  // about a\n  "a" // a, too\n]');
		gives(setValue('["a" /* A */, "b", /* C */ "c"]', [], ['c', 'a', 'b']), '[/* C */ "c", "a" /* A */, "b"]');
	});

	test('5. it goes on a line of its own if its comments need it', () => {
		gives(setValue('[1,\n  // about 2\n  2]', [], [2, 1]), '[\n  // about 2\n  2,\n  1]');
		gives(setValue('[1, 2, 3 // three\n]', [], [3, 1, 2]), '[\n  3, // three\n  1, 2\n]');
		gives(setValue('[1, 2, 3 // three\n]', [], [1, 3, 2]), '[1,\n  3, // three\n  2\n]');
		gives(setValue('[1, // one\n  2, 3]', [], [2, 1, 3]), '[2, 1, // one\n  3]');
	});

	test('5. among equal elements, the one that is still in its place', () => {
		const same = '[\n  1, // first\n  2,\n  1 // last\n]';
		gives(setValue(same, [], [2, 1]), '[\n  2,\n  1 // last\n]');
		gives(setValue(same, [], [1, 2]), '[\n  1, // first\n  2\n]');
	});

	test('5. in a long array too, only what is different is written again', () => {
		const items = Array.from({ length: 3000 }, (_, i) => i);
		const long = (numbers: number[]) => `[\n${numbers.map(i => `  // about ${i}\n  ${i}, // beside ${i}\n`).join('')}]`;
		const value = items.filter(i => i !== 7 && i !== 2990);
		value.splice(1500, 0, ...value.splice(20, 1)); // one goes far away
		const started = Date.now();
		gives(setValue(long(items), [], value), long(value));
		assert.ok(Date.now() - started < 5000, `it took ${Date.now() - started} ms`);
	});

	test('5. only what changes inside an element is written again', () => {
		const rules = lines`
			{
			  "rules": [
			    { "from": "/a", "to": "/b" }, // moved in 2024
			    {
			      "from": "/c", // the old shop
			      "to": "/d"
			    }
			  ]
			}
		`;
		gives(setValue(rules, ['rules'], [{ from: '/a', to: '/b' }, { from: '/c', to: '/shop' }]), rules.replace('/d', '/shop'));
		gives(setValue(rules, ['rules', 1, 'to'], '/shop'), rules.replace('/d', '/shop'));
		// a new one is written as the one it is put next to
		gives(insertValue(rules, ['rules', 0], { from: '/x', to: '/y' }),
			rules.replace('    { "from": "/a"', '    { "from": "/x", "to": "/y" },\n    { "from": "/a"'));
	});

	test('6. what cannot be kept is declared, with its place', () => {
		gives(setValue(text, ['host'], 'localhost'), lines`
			{
			  // SECTION: the server

			  // The port.
			  // Below 1024 it needs root.
			  "port": 8080, // default port
			  "host": "localhost"
			}
		`, [
			{ path: ['host'], text: '// about the host' },
			{ path: ['host'], text: '/* on every\n       interface */' }
		]);
		gives(setValue('{ "a": [\n  1, // one\n  2, // two\n  3\n] }', ['a'], [1, 7, 8, 3]), '{ "a": [\n  1, // one\n  7,\n  8,\n  3\n] }',
			[{ path: ['a', 1], text: '// two' }]);
		// what looks like a comment, in a string, is not
		gives(setValue('{ "a": ["/admin/**", "//x"] }', ['a'], 1), '{ "a": 1 }');
	});

	test('6. with a whole new object, each key keeps its comments', () => {
		const policy = lines`
			{
			  // why 429 and not 403: it is temporary
			  "status": 429,
			  "retryAfter": 60, // seconds
			  // agreed with the customer
			  "maxHits": 5
			}
		`;
		gives(setValue(policy, [], { status: 429, retryAfter: 120, maxHits: 5 }), policy.replace('60', '120'));
		gives(setValue(policy, [], { status: 429, burst: 2, maxHits: 5 }), lines`
			{
			  // why 429 and not 403: it is temporary
			  "status": 429,
			  "burst": 2,
			  // agreed with the customer
			  "maxHits": 5
			}
		`);
	});

	test('7. a key written twice is refused, not chosen', () => {
		const twice = '{ "a": 1, "b": { "c": 1, "c": 2 }, "a": 3 }';
		const message = /The key "[ac]" is written 2 times in the same object/;
		assert.throws(() => setValue(twice, ['a'], 5), message);
		assert.throws(() => removeValue(twice, ['b', 'c']), message);
		assert.throws(() => renameKey(twice, ['a'], 'z'), message);
		assert.throws(() => insertValue(twice, ['z'], 5, { after: 'a' }), message);
		assert.throws(() => setValue(twice, ['b'], { c: 5 }), message);
		gives(setValue(twice, ['b', 'd'], 5), '{ "a": 1, "b": { "c": 1, "c": 2, "d": 5 }, "a": 3 }'); // the others do not matter
	});

	test('8. the new text is read again: if it does not say what was asked, nobody gets it', () => {
		const wrong = (after: string) => () => edited('{ "a": 1 }', () => after, () => ({ a: 2 }));
		assert.strictEqual(wrong('{ "a": 2 }')().text, '{ "a": 2 }');
		assert.throws(wrong('{ "a": 3 }'), /This is a bug of ital8jsonc/);
		assert.throws(wrong('{ "a": 2, "b": 1 }'), /This is a bug of ital8jsonc/);
		assert.throws(wrong('{ "a": 2 '), /This is a bug of ital8jsonc/);
	});

	test('9. line breaks, indentation and last comma are those of the text', () => {
		gives(setValue('{\r\n\t"a": {}, // x\r\n\t"b": 2\r\n}\r\n', ['a', 'n'], [1]), '{\r\n\t"a": {\r\n\t\t"n": [\r\n\t\t\t1\r\n\t\t]\r\n\t}, // x\r\n\t"b": 2\r\n}\r\n');
		gives(setValue('{\n    "a": 1,\n}', ['b'], { c: 2 }), '{\n    "a": 1,\n    "b": {\n        "c": 2,\n    },\n}');
		gives(setValue('{\n    "a": 1\n}', ['b'], 2), '{\n    "a": 1,\n    "b": 2\n}');
		gives(removeValue('{\n  "a": 1,\n  "b": 2,\n}', ['b']), '{\n  "a": 1,\n}');
		gives(removeValue('{\n  "a": 1,\n  "b": 2\n}', ['b']), '{\n  "a": 1\n}');
	});

	test('9. compact JSON stays compact, and what is on one line stays on one line', () => {
		gives(setValue('{"a":1,"b":[1,2]}', ['c'], { x: [1, {}] }), '{"a":1,"b":[1,2],"c":{"x":[1,{}]}}');
		gives(setValue('{ "a": [0] }', ['a'], [0, 1]), '{ "a": [0, 1] }');
		gives(removeValue('{ "a": 1, "b": 2, "c": 3 }', ['a']), '{ "b": 2, "c": 3 }');
		gives(removeValue('{ "a": 1, "b": 2, "c": 3 }', ['b']), '{ "a": 1, "c": 3 }');
		gives(removeValue('{ "a": 1, "b": 2, "c": 3 }', ['c']), '{ "a": 1, "b": 2 }');
		gives(removeValue('{ "a": 1 }', ['a']), '{}');
		gives(removeValue('{"a": 1,}', ['a']), '{}');
	});

	test('9. keys have quotes if the others have them', () => {
		gives(setValue('{\n  port: 1\n}', ['host'], { name: 'x', 'a-b': 1 }), '{\n  port: 1,\n  host: {\n    name: "x",\n    "a-b": 1\n  }\n}');
		gives(renameKey('{ port: 1 }', ['port'], 'listen'), '{ listen: 1 }');
		gives(renameKey('{ port: 1 }', ['port'], 'listen-on'), '{ "listen-on": 1 }');
		gives(renameKey('{ "port": 1 }', ['port'], 'listen'), '{ "listen": 1 }');
	});
});

suite('setValue', () => {

	test('writes again only the value', () => {
		const text = '{ "a" : /* x */ 1.0 , "b":[ 1,2 ] /* y */ }';
		gives(setValue(text, ['a'], 2), '{ "a" : /* x */ 2 , "b":[ 1,2 ] /* y */ }');
		gives(setValue(text, ['b', 1], 'z'), '{ "a" : /* x */ 1.0 , "b":[ 1,"z" ] /* y */ }');
	});

	test('gives back the same text when the value is already that one', () => {
		const text = '﻿{ "a" : 1.0, "b": { "c": 1, "d": 2 } }';
		changesNothing(setValue(text, ['a'], 1), text);
		changesNothing(setValue(text, ['b'], { d: 2, c: 1 }), text);
		changesNothing(setValue(text, [], { b: { c: 1, d: 2 }, a: 1 }), text);
	});

	test('creates what is missing on the way', () => {
		gives(setValue('{}', ['a', 'b', 0, 'c'], 1), '{\n  "a": {\n    "b": [\n      {\n        "c": 1\n      }\n    ]\n  }\n}');
		gives(setValue('{ "a": {} }', ['a', 'b'], 1), '{ "a": { "b": 1 } }');
		gives(setValue('[1]', [1], 2), '[1, 2]');
	});

	test('puts a new key where it is told', () => {
		const text = '{\n  "a": 1, // one\n  "b": 2\n}';
		gives(setValue(text, ['z'], 0, { after: 'a' }), '{\n  "a": 1, // one\n  "z": 0,\n  "b": 2\n}');
		gives(setValue(text, ['z'], 0, { before: 'a' }), '{\n  "z": 0,\n  "a": 1, // one\n  "b": 2\n}');
		gives(setValue(text, ['b'], 0, { before: 'a' }), '{\n  "a": 1, // one\n  "b": 0\n}'); // it exists: it does not move
	});

	test('the byte order mark stays', () => {
		gives(setValue('﻿{ "a": 1 }', ['a'], 2), '﻿{ "a": 2 }');
	});

	test('a document that is a single value', () => {
		gives(setValue('// x\n1 // y', [], [2]), '// x\n[\n  2\n] // y');
	});

	test('refuses what it cannot do', () => {
		assert.throws(() => setValue('{ "a": 1 }', ['a', 'b'], 2), /\["a"\] is not an object: it cannot contain "b"/);
		assert.throws(() => setValue('{ "a": 1 }', [0], 2), /The root is not an array: it cannot contain 0/);
		assert.throws(() => setValue('[1]', [2], 2), /The root has 1 elements: the next one is 1, not 2/);
		assert.throws(() => setValue('{}', ['a', 1], 2), /\["a"\] does not exist: the first element of a new array is 0, not 1/);
		assert.throws(() => setValue('{ "a": 1 }', ['z'], 2, { after: 'x' }), /\["x"\] does not exist: nothing can be put next to it/);
		assert.throws(() => setValue('{ "a": 1 }', ['z'], 2, { after: 'a', before: 'a' }), /only one of/);
		for (const path of ['a', [-1], [1.5], [null], undefined]) {
			assert.throws(() => setValue('{}', path as any, 1), { name: 'TypeError', message: /^A path is an array of keys/ });
		}
	});

	test('refuses a broken text, and says where', () => {
		assert.throws(() => setValue('{\n  "a": tru\n}', ['b'], 1), { name: 'SyntaxError', message: 'Value expected at line 2, column 8' });
	});

	test('refuses values that JSON would silently change', () => {
		const itself: any = {};
		itself.itself = [itself];
		const cases: [unknown, string][] = [[NaN, 'NaN'], [-Infinity, '-Infinity'], [undefined, 'undefined'], [[undefined], 'undefined'],
			[() => 1, 'function'], [new Map([[1, 2]]), 'Map'], [{ a: [BigInt(1)] }, 'bigint'], [Symbol('x'), 'symbol']];
		for (const [value, name] of cases) {
			assert.throws(() => setValue('{}', ['a'], value), { name: 'TypeError', message: `JSON cannot write this value: ${name}` });
		}
		assert.throws(() => setValue('{}', ['a'], itself), /contains itself/);
		const shared = { x: 1 };
		gives(setValue('{"b":0}', ['a'], [shared, shared]), '{"b":0,"a":[{"x":1},{"x":1}]}');
		gives(setValue('{"b":0}', ['a'], { d: new Date(0), u: undefined, z: -0 }), '{"b":0,"a":{"d":"1970-01-01T00:00:00.000Z","z":0}}');
	});
});

suite('insertValue', () => {

	test('never changes what is already there', () => {
		assert.throws(() => insertValue('{ "a": 1 }', ['a'], 2), /\["a"\] already exists/);
		gives(insertValue('["b"]', [0], 'a'), '["a", "b"]');
	});

	test('does not create the object it goes into', () => {
		assert.throws(() => insertValue('{}', ['a', 'b'], 1), /\["a"\] does not exist: nothing can be inserted in it/);
	});

	test('refuses a position that makes no sense', () => {
		assert.throws(() => insertValue('[1]', [3], 1), RangeError);
		assert.throws(() => insertValue('[1]', [-2], 1), TypeError);
		assert.throws(() => insertValue('[1]', [0], 1, { after: 'a' }), /in an array the index says the position/);
		assert.throws(() => insertValue('{}', [-1], 1), /The root is not an array/);
		assert.throws(() => insertValue('{}', [], 1), /The path is empty/);
	});
});

suite('removeValue', () => {

	test('changes nothing if there is nothing to remove', () => {
		const text = '{ "a": { "b": [1] } } // x';
		for (const path of [['z'], ['a', 'z'], ['a', 'b', 1], ['a', 'b', 0, 'z'], ['constructor'], ['a', 'toString'], [0]]) {
			changesNothing(removeValue(text, path), text);
		}
		assert.throws(() => removeValue(text, []), /The path is empty/);
	});

	test('is not confused by strings and comments', () => {
		const text = lines`
			{
			  // "a": { "fake": 1 },
			  "s": "\"a\": }, // {",
			  "a": { "x": "}" }, // gone
			  "b": { "x": "{" }  // stays
			}
		`;
		gives(removeValue(text, ['a']), text.replace('  "a": { "x": "}" }, // gone\n', ''));
	});

	test('an empty line on one side stays one', () => {
		gives(removeValue('{\n  "a": 1,\n\n  "b": 2,\n\n  "c": 3\n}', ['b']), '{\n  "a": 1,\n\n  "c": 3\n}');
		gives(removeValue('{\n  "a": 1,\n\n  "b": 2\n}', ['b']), '{\n  "a": 1\n}');
		gives(removeValue('{\n  "a": 1,\n\n  "b": 2\n}', ['a']), '{\n  "b": 2\n}');
	});
});

suite('renameKey', () => {

	test('the key stays in its place, with everything around it', () => {
		const text = lines`
			{
			  // "/old/**": commented out
			  "one": { "/old/**": 1 }, // "/old/**"
			  // about the rule
			  "/old/**" : /* x */ { "k" : 1 }, // beside
			  "last": "/old/**"
			}
		`;
		gives(renameKey(text, ['/old/**'], '{{admin}}/**'), text.replace('  "/old/**" :', '  "{{admin}}/**" :'));
		gives(renameKey(text, ['one', '/old/**'], 'new'), text.replace('{ "/old/**": 1 }', '{ "new": 1 }'));
	});

	test('refuses a name that is taken', () => {
		assert.throws(() => renameKey('{ "a": 1, "b": 2 }', ['a'], 'b'), /\["b"\] already exists/);
	});

	test('changes nothing if the key does not exist, or already has that name', () => {
		const text = '{ "a": 1 }';
		changesNothing(renameKey(text, ['z'], 'b'), text);
		changesNothing(renameKey(text, ['a'], 'a'), text);
		changesNothing(renameKey(text, ['constructor'], 'b'), text);
	});

	test('only keys have a name', () => {
		assert.throws(() => renameKey('[1]', [0], 'a'), TypeError);
		assert.throws(() => renameKey('{ "a": 1 }', ['a'], 5 as any), TypeError);
	});
});

suite('found by the random tests', () => {

	// Each of these was wrong once. The random tests found them; here they have a name.

	test('a new name takes no quotes if the old one had them only out of need', () => {
		gives(renameKey('{\n  port: 1,\n  "a-b": 2\n}', ['a-b'], 'host'), '{\n  port: 1,\n  host: 2\n}');
	});

	test('if something new appears, the comment of what disappears is declared', () => {
		// "a" may have been removed, or may have become "x": nobody can tell
		gives(setValue('[\n  "a", // A\n  "b",\n  "c" // C\n]', [], ['b', 'x']), '[\n  "b",\n  "x" // C\n]', [{ path: [0], text: '// A' }]);
		gives(setValue('[\n  "a", // A\n  "b"\n]', [], ['b']), '[\n  "b"\n]');
	});

	test('a comment is never both declared and still there', () => {
		const text = '[\n  1,\n  2\n  , // two\n  3\n]'; // the comma is on another line
		const { text: after, droppedComments } = setValue(text, [], [1, 9]);
		assert.deepStrictEqual([after.includes('// two'), droppedComments], [false, [{ path: [1], text: '// two' }]]);
	});
});

suite('keys that need care', () => {

	const names = ['regex:^/user/\\d+$', '"', '\'', '\\', '\n', '', '/perché/**', '__proto__', 'constructor', 'a: 1, b', '// x', '0'];

	for (const name of names) {
		test(JSON.stringify(name), () => {
			const text = '{\n  "first": 1 // mine\n}';
			const added = setValue(text, [name], { x: 1 }).text;
			assert.deepStrictEqual(Object.getOwnPropertyDescriptor(parseStrict(added), name)?.value, { x: 1 });
			const changed = setValue(added, [name, 'x'], 2).text;
			const renamed = renameKey(changed, [name], 'second').text;
			assert.strictEqual(renamed, '{\n  "first": 1, // mine\n  "second": {\n    "x": 2\n  }\n}');
			assert.strictEqual(renameKey(renamed, ['second'], name).text, changed);
			assert.strictEqual(removeValue(changed, [name]).text, text);
		});
	}

	test('the same key, written with an escape', () => {
		gives(setValue('{ "\\u0061": 1 }', ['a'], 2), '{ "\\u0061": 2 }');
	});
});

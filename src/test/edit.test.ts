/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { applyEdits, Edit, findNodeAtLocation, FormattingOptions, getNodePath, ModificationOptions, modify, parse, ParseError, parseTree } from '../main.js';

suite('JSON - edits', () => {

	function assertEdit(content: string, edits: Edit[], expected: string) {
		assert.ok(edits);
		let lastEditOffset = content.length;
		for (let i = edits.length - 1; i >= 0; i--) {
			let edit = edits[i];
			assert.ok(edit.offset >= 0 && edit.length >= 0 && edit.offset + edit.length <= content.length);
			assert.ok(typeof edit.content === 'string');
			assert.ok(lastEditOffset >= edit.offset + edit.length); // make sure all edits are ordered
			lastEditOffset = edit.offset;
			content = content.substring(0, edit.offset) + edit.content + content.substring(edit.offset + edit.length);
		}
		assert.strictEqual(content, expected);
	}

	let formattingOptions: FormattingOptions = {
		insertSpaces: true,
		tabSize: 2,
		eol: '\n',
		keepLines: false
	};

	let options: ModificationOptions = {
		formattingOptions
	};

	test('set property', () => {
		let content = '{\n  "x": "y"\n}';
		let edits = modify(content, ['x'], 'bar', options);
		assertEdit(content, edits, '{\n  "x": "bar"\n}');

		content = 'true';
		edits = modify(content, [], 'bar', options);
		assertEdit(content, edits, '"bar"');

		content = '{\n  "x": "y"\n}';
		edits = modify(content, ['x'], { key: true }, options);
		assertEdit(content, edits, '{\n  "x": {\n    "key": true\n  }\n}');

		content = '{\n  "a": "b",  "x": "y"\n}';
		edits = modify(content, ['a'], null, options);
		assertEdit(content, edits, '{\n  "a": null,  "x": "y"\n}');
	});

	test('set the effective duplicate property value', () => {
		const text = '{"key":1,"key":2,"outer":{"key":3,"key":4},"other":5}';
		const topLevel = applyEdits(text, modify(text, ['key'], 6, {}));
		assert.strictEqual(topLevel, '{"key":1,"key":6,"outer":{"key":3,"key":4},"other":5}');
		assert.deepStrictEqual(parse(topLevel), { key: 6, outer: { key: 4 }, other: 5 });

		const nested = applyEdits(text, modify(text, ['outer', 'key'], 7, {}));
		assert.strictEqual(nested, '{"key":1,"key":2,"outer":{"key":3,"key":7},"other":5}');
		assert.deepStrictEqual(parse(nested), { key: 2, outer: { key: 7 }, other: 5 });

		const duplicateParent = '{"outer":{"key":1},"other":5,"outer":{"key":2}}';
		const changedParent = applyEdits(duplicateParent, modify(duplicateParent, ['outer', 'key'], 8, {}));
		assert.strictEqual(changedParent, '{"outer":{"key":1},"other":5,"outer":{"key":8}}');
		assert.deepStrictEqual(parse(changedParent), { outer: { key: 8 }, other: 5 });

		const formatted = '{\n  "key": 1,\n  "other": 5,\n  "key": 2\n}';
		const changedFormatted = applyEdits(formatted, modify(formatted, ['key'], 9, options));
		assert.strictEqual(changedFormatted, '{\n  "key": 1,\n  "other": 5,\n  "key": 9\n}');
		assert.deepStrictEqual(parse(changedFormatted), { key: 9, other: 5 });
	});

	test('insert property', () => {
		let content = '{}';
		let edits = modify(content, ['foo'], 'bar', options);
		assertEdit(content, edits, '{\n  "foo": "bar"\n}');

		edits = modify(content, ['foo', 'foo2'], 'bar', options);
		assertEdit(content, edits, '{\n  "foo": {\n    "foo2": "bar"\n  }\n}');

		content = '{\n}';
		edits = modify(content, ['foo'], 'bar', options);
		assertEdit(content, edits, '{\n  "foo": "bar"\n}');

		content = '  {\n  }';
		edits = modify(content, ['foo'], 'bar', options);
		assertEdit(content, edits, '  {\n    "foo": "bar"\n  }');

		content = '{\n  "x": "y"\n}';
		edits = modify(content, ['foo'], 'bar', options);
		assertEdit(content, edits, '{\n  "x": "y",\n  "foo": "bar"\n}');

		content = '{\n  "x": "y"\n}';
		edits = modify(content, ['e'], 'null', options);
		assertEdit(content, edits, '{\n  "x": "y",\n  "e": "null"\n}');

		edits = modify(content, ['x'], 'bar', options);
		assertEdit(content, edits, '{\n  "x": "bar"\n}');

		content = '{\n  "x": {\n    "a": 1,\n    "b": true\n  }\n}\n';
		edits = modify(content, ['x'], 'bar', options);
		assertEdit(content, edits, '{\n  "x": "bar"\n}\n');

		edits = modify(content, ['x', 'b'], 'bar', options);
		assertEdit(content, edits, '{\n  "x": {\n    "a": 1,\n    "b": "bar"\n  }\n}\n');

		edits = modify(content, ['x', 'c'], 'bar', { formattingOptions, getInsertionIndex: () => 0 });
		assertEdit(content, edits, '{\n  "x": {\n    "c": "bar",\n    "a": 1,\n    "b": true\n  }\n}\n');

		edits = modify(content, ['x', 'c'], 'bar', { formattingOptions, getInsertionIndex: () => 1 });
		assertEdit(content, edits, '{\n  "x": {\n    "a": 1,\n    "c": "bar",\n    "b": true\n  }\n}\n');

		edits = modify(content, ['x', 'c'], 'bar', { formattingOptions, getInsertionIndex: () => 2 });
		assertEdit(content, edits, '{\n  "x": {\n    "a": 1,\n    "b": true,\n    "c": "bar"\n  }\n}\n');

		edits = modify(content, ['c'], 'bar', options);
		assertEdit(content, edits, '{\n  "x": {\n    "a": 1,\n    "b": true\n  },\n  "c": "bar"\n}\n');

		content = '{\n  "a": [\n    {\n    } \n  ]  \n}';
		edits = modify(content, ['foo'], 'bar', options);
		assertEdit(content, edits, '{\n  "a": [\n    {\n    } \n  ],\n  "foo": "bar"\n}');

		content = '';
		edits = modify(content, ['foo', 0], 'bar', options);
		assertEdit(content, edits, '{\n  "foo": [\n    "bar"\n  ]\n}');

		content = '//comment';
		edits = modify(content, ['foo', 0], 'bar', options);
		assertEdit(content, edits, '{\n  "foo": [\n    "bar"\n  ]\n} //comment');
	});

	test('remove property using its node path', () => {
		const content = '{"outer":{"remove":1,"keep":2},"sibling":3}';
		const root = parseTree(content)!;
		const property = findNodeAtLocation(root, ['outer'])!.children![0];
		const edits = modify(content, getNodePath(property), undefined, {});
		assertEdit(content, edits, '{"outer":{"keep":2},"sibling":3}');
	});

	test('remove property', () => {
		let content = '{\n  "x": "y"\n}';
		let edits = modify(content, ['x'], undefined, options);
		assertEdit(content, edits, '{\n}');

		content = '{\n  "x": "y", "a": []\n}';
		edits = modify(content, ['x'], undefined, options);
		assertEdit(content, edits, '{\n  "a": []\n}');

		content = '{\n  "x": "y", "a": []\n}';
		edits = modify(content, ['a'], undefined, options);
		assertEdit(content, edits, '{\n  "x": "y"\n}');
	});

	test('remove property whose parent does not exist', () => {
		let content = '{\n  "x": "y"\n}';
		let edits = modify(content, ['[typescript]', 'editor.formatOnSave'], undefined, options);
		assertEdit(content, edits, content);

		content = '';
		edits = modify(content, ['x'], undefined, options);
		assertEdit(content, edits, content);
	});

	test('remove the only property with a trailing comma', () => {
		let content = '{\n  "x": "y",\n}';
		let edits = modify(content, ['x'], undefined, options);
		assertEdit(content, edits, '{\n}');

		content = '{\n  "a": {\n    "x": "y",\n  }\n}';
		edits = modify(content, ['a', 'x'], undefined, options);
		assertEdit(content, edits, '{\n  "a": {\n  }\n}');

		// the comment beside it goes away too, before or after the comma
		content = '{\n  "x": "y", // note\n}';
		edits = modify(content, ['x'], undefined, options);
		assertEdit(content, edits, '{\n}');
	});

	test('remove first property keeps standalone comment before next property', () => {
		const content = '{\n  "x": "y",\n  // This is a comment\n  "test": "1"\n}';
		const edits = modify(content, ['x'], undefined, options);
		assertEdit(content, edits, '{\n  // This is a comment\n  "test": "1"\n}');
	});

	test('remove first property separates trailing and standalone comments without formatting', () => {
		const content = '{"nested": {\r\n  "a": 1, // about a\r\n  /* about b */\r\n  // more about b\r\n  "b": 2\r\n}}';
		const edits = modify(content, ['nested', 'a'], undefined, {});
		assertEdit(content, edits, '{"nested": {\r\n  /* about b */\r\n  // more about b\r\n  "b": 2\r\n}}');
	});

	test('remove first property ignores commas and line breaks inside trailing comments', () => {
		const content = '{"a": 1 /* a,\ncontinued */, /* a\ncontinued */\n  // b\n  "b": 2}';
		const edits = modify(content, ['a'], undefined, {});
		assertEdit(content, edits, '{\n  // b\n  "b": 2}');
	});

	for (const eol of ['\n', '\r\n']) {
		for (const formatted of [true, false]) {
			const commentOptions: ModificationOptions = formatted ? { formattingOptions: { ...formattingOptions, eol } } : {};
			const cases: [string, string[], unknown, string][] = [
				['{\n  "a": 1 // keep\n}', ['b'], 2, '{\n  "a": 1, // keep\n  "b": 2\n}'],
				['{\n  "a": 1, // keep\n}', ['b'], 2, '{\n  "a": 1, // keep\n  "b": 2,\n}'],
				['{\n  "a": 1, // keep\n  "b": 2\n}', ['b'], undefined, '{\n  "a": 1 // keep\n}'],
				['{\n  "a": 1,\n  "b": 2 // remove\n}', ['b'], undefined, '{\n  "a": 1\n}'],
				['{\n  "a": 1, // keep\n  "b": 2, // remove\n}', ['b'], undefined, '{\n  "a": 1 // keep\n}'],
				['{\n  "a": 1, // keep\n  "b": 2, // remove\n  "c": 3\n}', ['b'], undefined, '{\n  "a": 1, // keep\n  "c": 3\n}'],
				['{\n  "a": 1 // remove\n}', ['a'], undefined, '{\n}']
			];
			for (const [input, path, value, output] of cases) {
				test(`property inline comments (${JSON.stringify(eol)}, format=${formatted}): ${input}, value=${value}`, () => {
					const content = input.replace(/\n/g, eol);
					const edits = modify(content, path, value, commentOptions);
					if (formatted) {
						assertEdit(content, edits, output.replace(/\n/g, eol));
					} else {
						const result = applyEdits(content, edits);
						const errors: ParseError[] = [];
						assert.deepEqual(parse(result, errors, { allowTrailingComma: true }), parse(output));
						assert.deepEqual(errors, []);
						assert.ok(!result.includes('// remove'));
						if (input.includes('// keep')) {
							assert.match(result, /"a": 1,? *\/\/ keep/);
						}
					}
				});
			}
		}
	}

	test('property block comments and following standalone comments', () => {
		const content = '{\n  "a": 1 /* keep */\n  // standalone\n}';
		assertEdit(content, modify(content, ['b'], 2, options), '{\n  "a": 1, /* keep */\n  "b": 2\n  // standalone\n}');
		const remove = '{\n  "a": 1, /* keep */\n  "b": 2 /* remove */\n}';
		assertEdit(remove, modify(remove, ['b'], undefined, options), '{\n  "a": 1 /* keep */\n}');
	});

	test('insert property after inline comment at custom index', () => {
		const content = '{\n  "a": 1, // keep\n  "c": 3\n}';
		assertEdit(content, modify(content, ['b'], 2, { ...options, getInsertionIndex: () => 1 }),
			'{\n  "a": 1, // keep\n  "b": 2,\n  "c": 3\n}');
	});

	test('set item', () => {
		let content = '{\n  "x": [1, 2, 3],\n  "y": 0\n}';

		let edits = modify(content, ['x', 0], 6, options);
		assertEdit(content, edits, '{\n  "x": [6, 2, 3],\n  "y": 0\n}');

		edits = modify(content, ['x', 1], 5, options);
		assertEdit(content, edits, '{\n  "x": [1, 5, 3],\n  "y": 0\n}');

		edits = modify(content, ['x', 2], 4, options);
		assertEdit(content, edits, '{\n  "x": [1, 2, 4],\n  "y": 0\n}');

		edits = modify(content, ['x', 3], 3, options);
		assertEdit(content, edits, '{\n  "x": [\n    1,\n    2,\n    3,\n    3\n  ],\n  "y": 0\n}');
	});

	test('insert item at 0; isArrayInsertion = true', () => {
		let content = '[\n  2,\n  3\n]';
		let edits = modify(content, [0], 1, { formattingOptions, isArrayInsertion: true });
		assertEdit(content, edits, '[\n  1,\n  2,\n  3\n]');
	});

	test('insert item at 0 in empty array', () => {
		let content = '[\n]';
		let edits = modify(content, [0], 1, options);
		assertEdit(content, edits, '[\n  1\n]');
	});

	test('insert item at an index; isArrayInsertion = true', () => {
		let content = '[\n  1,\n  3\n]';
		let edits = modify(content, [1], 2, { formattingOptions, isArrayInsertion: true });
		assertEdit(content, edits, '[\n  1,\n  2,\n  3\n]');
	});

	test('insert item at an index in empty array', () => {
		let content = '[\n]';
		let edits = modify(content, [1], 1, options);
		assertEdit(content, edits, '[\n  1\n]');
	});

	test('insert item at end index', () => {
		let content = '[\n  1,\n  2\n]';
		let edits = modify(content, [2], 3, options);
		assertEdit(content, edits, '[\n  1,\n  2,\n  3\n]');
	});

	test('insert item at end to empty array', () => {
		let content = '[\n]';
		let edits = modify(content, [-1], 'bar', options);
		assertEdit(content, edits, '[\n  "bar"\n]');
	});

	test('insert item at end', () => {
		let content = '[\n  1,\n  2\n]';
		let edits = modify(content, [-1], 'bar', options);
		assertEdit(content, edits, '[\n  1,\n  2,\n  "bar"\n]');
	});

	test('remove item in array with one item', () => {
		let content = '[\n  1\n]';
		let edits = modify(content, [0], void 0, options);
		assertEdit(content, edits, '[]');
	});

	for (const [content, index] of [['[]', 0], ['[1]', 1], ['[1]', 99], ['[1,2]', 2], ['[1,2]', -2]] as const) {
		test(`reject removing array index ${index} from ${content}`, () => {
			assert.throws(() => modify(content, [index], void 0, options), {
				name: 'Error',
				message: `Can not remove Array index ${index} as length is not sufficient`
			});
		});
	}

	test('remove item in the middle of the array', () => {
		let content = '[\n  1,\n  2,\n  3\n]';
		let edits = modify(content, [1], void 0, options);
		assertEdit(content, edits, '[\n  1,\n  3\n]');
	});

	test('remove last item in the array', () => {
		let content = '[\n  1,\n  2,\n  "bar"\n]';
		let edits = modify(content, [2], void 0, options);
		assertEdit(content, edits, '[\n  1,\n  2\n]');
	});

	test('remove last item in the array if ends with comma', () => {
		let content = '[\n  1,\n  "foo",\n  "bar",\n]';
		let edits = modify(content, [2], void 0, options);
		assertEdit(content, edits, '[\n  1,\n  "foo"\n]');
	});

	test('remove last item in the array if there is a comment in the beginning', () => {
		let content = '// This is a comment\n[\n  1,\n  "foo",\n  "bar"\n]';
		let edits = modify(content, [2], void 0, options);
		assertEdit(content, edits, '// This is a comment\n[\n  1,\n  "foo"\n]');
	});

	test('remove last string item in array without formatting', () => {
		let content = '{"items":["1","2"]}';
		let edits = modify(content, ['items', 1], void 0, {});
		assertEdit(content, edits, '{"items":["1"]}');
	});

	test('remove last number item in array without formatting', () => {
		let content = '{"items":[1,2]}';
		let edits = modify(content, ['items', 1], void 0, {});
		assertEdit(content, edits, '{"items":[1]}');
	});

	test('set property without formatting', () => {
		let content = '{\n  "x": [1, 2, 3],\n  "y": 0\n}';

		let edits = modify(content, ['x', 0], { a: 1, b: 2 }, { formattingOptions });
		assertEdit(content, edits, '{\n  "x": [{\n      "a": 1,\n      "b": 2\n    }, 2, 3],\n  "y": 0\n}');

		edits = modify(content, ['x', 0], { a: 1, b: 2 }, { formattingOptions: undefined });
		assertEdit(content, edits, '{\n  "x": [{"a":1,"b":2}, 2, 3],\n  "y": 0\n}');
	});

	// test added for the keepLines feature
	test('insert property when keepLines is true', () => {

		let content = '{}';
		let edits = modify(content, ['foo', 'foo2'], 'bar', options);
		assertEdit(content, edits, '{\n  "foo": {\n    "foo2": "bar"\n  }\n}');
	});

	// From here on: problems found in ital8jsonc after taking in the pull requests above.

	function both(content: string, path: (string | number)[], value: any, formatted: string, unformatted: string, more: ModificationOptions = {}): void {
		assert.strictEqual(applyEdits(content, modify(content, path, value, { ...options, ...more })), formatted);
		assert.strictEqual(applyEdits(content, modify(content, path, value, more)), unformatted);
	}

	test('the closing bracket does not end up in the comment of the previous value', () => {
		both('{\n  "a": 1, // keep\n  "b": 2}', ['b'], undefined, '{\n  "a": 1 // keep\n}', '{\n  "a": 1 // keep\n}');
		both('[\n  1, // keep\n  2]', [1], undefined, '[\n  1 // keep\n]', '[\n  1 // keep\n]');
	});

	test('the whole lines that change are formatted, not only the changed characters', () => {
		both('{\n  "a":1,"b":2, // keep\n  "c":3\n}', ['c'], undefined, '{\n  "a": 1,\n  "b": 2 // keep\n}', '{\n  "a":1,"b":2 // keep\n}');
	});

	test('a comma on another line is removed with its only property', () => {
		both('{\n  "a": 1 // bye\n  ,\n}', ['a'], undefined, '{\n}', '{\n}');
	});

	test('the comments of array elements stay with them, as those of properties', () => {
		both('[\n  1, // one\n  2 // two\n]', [1], undefined, '[\n  1 // one\n]', '[\n  1 // one\n]');
		both('[\n  1, // one\n  2 // two\n]', [0], undefined, '[\n  2 // two\n]', '[\n  2 // two\n]');
		both('[\n  1, // one\n  2 // two\n]', [-1], 3, '[\n  1, // one\n  2, // two\n  3\n]', '[\n  1, // one\n  2, // two\n  3\n]');
		both('[\n  1, // one\n  2 // two\n]', [1], 3, '[\n  1, // one\n  3,\n  2 // two\n]', '[\n  1, // one\n  3,\n  2 // two\n]', { isArrayInsertion: true });
		both('[\n  // about one\n  1\n]', [0], 0, '[\n  0,\n  // about one\n  1\n]', '[\n  0,\n  // about one\n  1\n]', { isArrayInsertion: true });
	});

	test('an index after the last one adds an element, and what is on one line stays there', () => {
		both('[\n  1 // one\n]', [1], 2, '[\n  1, // one\n  2\n]', '[\n  1, // one\n  2\n]');
		assert.strictEqual(applyEdits('{ "a": 1 }', modify('{ "a": 1 }', ['b'], 2, {})), '{ "a": 1, "b": 2 }');
		assert.strictEqual(applyEdits('[1, 2]', modify('[1, 2]', [-1], 3, {})), '[1, 2, 3]');
		assert.strictEqual(applyEdits('[1, 2]', modify('[1, 2]', [0], 0, { isArrayInsertion: true })), '[0, 1, 2]');
	});

	test('the comment beside the bracket stays there', () => {
		both('{ // all\n}', ['a'], 1, '{ // all\n  "a": 1\n}', '{ // all\n  "a": 1\n}');
		both('{ // all\n  "a": 1\n}', ['b'], 2, '{ // all\n  "b": 2,\n  "a": 1\n}', '{ // all\n  "b": 2,\n  "a": 1\n}', { getInsertionIndex: () => 0 });
	});

	test('an error somewhere else in the text does not matter', () => {
		const broken = '{\n  "x": { "y": tru },\n  "a": 1 // one\n}';
		both(broken, ['b'], 2, broken.replace('1 // one', '1, // one\n  "b": 2'), broken.replace('1 // one', '1, // one\n  "b": 2'));
	});

	test('an error right there: it does what it can, and does not throw', () => {
		const cases: [string, (string | number)[], any, string][] = [
			['{"a": 1 "b": 2}', ['b'], undefined, '{"a": 1}'],
			['{"a": 1 "b": 2}', ['c'], 3, '{"a": 1 "b": 2,"c": 3}'],
			['{"a": [1', ['a', -1], 2, '{"a": [1,2'],
		];
		for (const [content, path, value, expected] of cases) {
			assert.strictEqual(applyEdits(content, modify(content, path, value, {})), expected);
		}
		// a property without its value
		assert.doesNotThrow(() => modify('{"": :}', ['a', 'b', 0], 9, options));
		assert.doesNotThrow(() => modify('{\n  "": :,\n  "a": 1\n}', ['b'], { c: 9 }, options));
	});

	test('what becomes empty on one line stays there', () => {
		for (const [content, path, expected] of [
			['{ "a": 1 }', ['a'], '{}'], ['{"a":1}', ['a'], '{}'], ['[ 1 ]', [0], '[]'], ['{ "a": { "b": 1 } }', ['a', 'b'], '{ "a": {} }'],
			['{\n  "a": 1\n}', ['a'], '{\n}'], ['[\n  1\n]', [0], '[]']
		] as [string, (string | number)[], string][]) {
			assert.strictEqual(applyEdits(content, modify(content, path, undefined, {})), expected);
		}
	});

	test('an error before or after it: the comments are kept all the same', () => {
		const inside = '{\n    "a": 1, // a\n    "b": 2 // b\n  }';
		for (const [before, after] of [['{ "x": tru, "o": ', ' }'], ['{ "o": ', ', "x": tru }'], ['{ "x": tru, "o": ', ', "y": tru }'], ['[tru, ', ']'], ['{ "x" 1, "o": ', ''], ['{ "o": ', ''], ['[', ', 1'], ['[{ "y": [', '']]) {
			const path = before.startsWith('[{') ? [0, 'y', 0] : before.startsWith('[') ? [0] : ['o']; // the parser leaves out what it cannot read
			const change = (key: string, value: unknown) => applyEdits(before + inside + after, modify(before + inside + after, [...path, key], value, {}));
			assert.strictEqual(change('b', undefined), before + '{\n    "a": 1 // a\n  }' + after);
			assert.strictEqual(change('c', 3), before + '{\n    "a": 1, // a\n    "b": 2, // b\n    "c": 3\n  }' + after);
		}
	});

	test('texts that are broken right where the change goes: as in jsonc-parser', () => {
		const at = (index: number): ModificationOptions => ({ getInsertionIndex: () => index });
		const insertion: ModificationOptions = { isArrayInsertion: true };
		const cases: [string, (string | number)[], any, string, ModificationOptions?][] = [
			['{"a": 1 "b": 2}', ['b'], undefined, '{"a": 1}'],
			['{"a": 1 "b": 2}', ['a'], undefined, '{"b": 2}'],
			['{"a": 1 "b": 2}', ['a'], 5, '{"a": 5 "b": 2}'],
			['{"a": 1 "b": 2}', ['z'], undefined, '{"a": 1 "b": 2}'],
			['{"a": 1 "b": 2}', ['z'], 3, '{"z": 3,"a": 1 "b": 2}', at(0)],
			['{"a": 1 "b": 2}', ['z'], 3, '{"a": 1,"z": 3 "b": 2}', at(1)],
			['{ x }', ['a'], 1, '{ x ,"a": 1}'], // x is a key without its value
			['{"x"}', ['a'], 1, '{"x","a": 1}'],
			['{ "o": {x}, "b": 1 }', ['a'], 1, '{ "o": {x}, "b": 1, "a": 1 }'], // the broken part is somewhere else
			['{"x"', ['a'], 1, '{"x","a": 1'], // there is no bracket either
			['{"a": 1, "b": {"c": 1}', ['b', 'c'], undefined, '{"a": 1, "b": {}'], // the bracket that is there is of "b"
			['{"a": 1, "b": {"c": 1}', ['b'], undefined, '{"a": 1'],
			['{"a": 1, "b": {"c": 1}', ['d'], 2, '{"a": 1, "b": {"c": 1},"d": 2'],
			['[1, [2]', [-1], 3, '[1, [2],3'],
			['[1, [2]', [1], undefined, '[1'],
			['[[2]', [0], undefined, '['],
			['[12', [0], undefined, '['],
			['[1, 23', [1], undefined, '[1'],
			['{"a": 12 ', ['b'], 3, '{"a": 12,"b": 3 '],
			['{"a": 12 ', ['a'], undefined, '{ '],
			['[12 // x', [-1], 3, '[12,3 // x'],
			['{"b": 1,"x"', ['a'], 1, '{"b": 1,"x","a": 1'],
			['{"b": 1,"x"', ['x'], undefined, '{"b": 1,"x"'],
			['{"o": {x}', ['o', 'a'], 1, '{"o": {x,"a": 1}'],
			['{ # }', ['a'], 1, '{"a": 1 # }'],
			['{ "a": 1 x }', ['a'], undefined, '{x }'],
			['[1 2]', [0], undefined, '[2]'],
			['[1 2]', [1], undefined, '[1]'],
			['[1 2 3]', [1], undefined, '[1 3]'],
			['[1 x]', [0], undefined, '[]'],
			['[1 2]', [-1], 3, '[1 2,3]'],
			['[ x ]', [-1], 3, '[3 x ]'],
			['[1 2]', [1], 9, '[1 9]'],
			['[1 2]', [1], 9, '[1,9 2]', insertion],
			['[1 2]', [0], 9, '[9,1 2]', insertion],
			['[ x ]', [0], 9, '[9 x ]'],
			['[1 2]', [7], 9, '[1 2,9]'],
			['', ['a'], 1, '{"a":1}'],
			['', ['a', 0], 1, '{"a":[1]}'],
		];
		for (const [content, path, value, expected, more] of cases) {
			assert.deepStrictEqual([content, path, applyEdits(content, modify(content, path, value, more || {}))], [content, path, expected]);
			assert.doesNotThrow(() => modify(content, path, value, { ...options, ...more }));
		}
	});

	test('it says what cannot be done, and calls things by their name', () => {
		assert.throws(() => modify('"x"', ['a'], 1, {}), { message: 'Can not add property to parent of type string' });
		assert.throws(() => modify('[1]', ['a'], 1, {}), { message: 'Can not add property to parent of type array' });
		assert.throws(() => modify('{"a":1}', [0], 1, {}), { message: 'Can not add index to parent of type object' });
		assert.throws(() => modify('[1 2]', [7], undefined, {}), { message: 'Can not remove Array index 7 as length is not sufficient' });
	});

	test('applyEdits: any order, several in the same place, never one over the other', () => {
		const insert = (offset: number, content: string): Edit => ({ offset, length: 0, content });
		assert.strictEqual(applyEdits('abc', [insert(3, 'Z'), { offset: 1, length: 1, content: '' }, insert(0, 'X')]), 'XacZ');
		assert.strictEqual(applyEdits('abc', [{ offset: 1, length: 1, content: 'B' }, insert(1, '-')]), 'a-Bc');
		assert.strictEqual(applyEdits('abc', []), 'abc');
		assert.throws(() => applyEdits('abc', [{ offset: 0, length: 2, content: '' }, { offset: 1, length: 1, content: '' }]), /Overlapping edit/);
	});
});

/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { env } from 'node:process';

/**
 * How many random cases to try. The numbers in the tests keep the suite short: to look much further, multiply them, for
 * example with `TEST_ROUNDS=20 npm test`. Each round has different cases.
 */
export function rounds(count: number): number {
	return count * (Number(env.TEST_ROUNDS) || 1);
}

/** Random choices that are the same at every run: a failure can always be reproduced. */
export class Random {
	constructor(private seed: number) { }

	below(n: number): number {
		this.seed = (Math.imul(this.seed, 1103515245) + 12345) >>> 0;
		return (this.seed >>> 8) % n;
	}
	/** True once in n. */
	once(n: number): boolean {
		return this.below(n) === 0;
	}
	pick<T>(items: readonly T[]): T {
		return items[this.below(items.length)];
	}
	list<T>(max: number, item: () => T): T[] {
		return Array.from({ length: this.below(max + 1) }, item);
	}
}

/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Italo Paesano.
 *  Licensed under the MIT License. See LICENSE.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import { Extension } from './index.js';

/** A comma after the last value of an object or an array: `[1, 2,]`. */
export const trailingComma: Extension = {
	syntax: { allowTrailingComma: true }
};

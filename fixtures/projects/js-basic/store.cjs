"use strict";

const { slugify } = require("./slug");
const config = require("./config");

/**
 * Guarda un artículo.
 *
 * @param {string} name Nombre del artículo.
 * @param {number} [price=0] Precio en euros.
 * @returns {string} Su identificador.
 * @throws {TypeError} Si no hay nombre.
 * @example
 * save("Té", 2);
 */
function save(name, price = 0) {
  return slugify(name);
}

/** @type {Map<string, number>} */
let prices = new Map();
var total = 0;

const clear = () => prices.clear();

module.exports = { save, remove: clear, config };
module.exports.count = function () {
  return prices.size;
};
exports.VERSION = "1.0";
exports.Store = class {
  #items = [];
  static empty = false;

  /** @returns {number} */
  get size() {
    return this.#items.length;
  }
};

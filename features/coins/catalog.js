// What the coins feature gives and sells. Change this file to fit the app: the
// server reads it once at start, and a price only ever comes from here (never
// from the page).
//
//   daily   coins a signed-in person can collect once a day (0 = no daily gift)
//   items   what coins buy: { id, name, about, price, many? }
//             id     lowercase letters, digits and dashes; never change one that was sold
//             price  whole coins, 1 or more
//             many   true = can be bought again and again (the wallet counts them);
//                    left out = bought once and kept
//
// After a purchase the wallet's `owned` holds { "<id>": count }; the app decides
// what owning it means (a theme, an extra life, a badge).
'use strict';

module.exports = {
  daily: 10,
  items: [
    { id: 'gold-badge', name: 'Gold badge', about: 'Shown next to your name', price: 50 },
    { id: 'night-theme', name: 'Night theme', about: 'A darker look for the app', price: 30 },
    { id: 'boost', name: 'Boost', about: 'Use one whenever you like', price: 5, many: true },
  ],
};

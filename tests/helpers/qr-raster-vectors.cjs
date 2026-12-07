const coffee = 'https://q.coffee/?pkg=%7C00004DWCY%7C10%D0%A1%D0%A4002%7C250%7C1';

function bitmap(artwork) {
  const mask = Buffer.alloc(artwork.total ** 2);
  for (const match of artwork.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const position = Number(match[1]) + Number(match[2]) * artwork.total;
    mask.fill(1, position, position + Number(match[3]));
  }
  return mask;
}

// One byte per module including the quiet zone, sampled from CLARiSOFT Draw.
// The v4/M symbol was also sampled independently from the coffee-label screenshot.
const vectors = [
  [coffee, 4, 1, 33, '14eb25a78ec4cd6475ef1ed24481cd0b0bca30a1f7102b5df5fe0a2d4a0b2854'],
  [coffee, 7, 0, 45, 'b23b335b72872b95bd339ddbbccf3857d3e08d0fe8c7820ea51c94edd2b01a26'],
  [coffee, 7, 3, 45, 'b2ae986b592c8801225ae455c6ae4f3936b574dce5cd3b6c330a2fab445444d5'],
  ['123456789012345', 1, 1, 21, 'edf6d802ca3efdb4425b6e0a0c9b6bb055e424469b779cb4662877a906f1d9c0'],
  ['Кофе Арабика 250 г', 0, 1, 29, '93b529c2f7d4c7d859f3a1eeed973457946bea90ff224a6b7fbca6328020f397'],
  ['A12345678901234567&hello+x9UU', 0, 3, 33, '47736df3e508c2aef58fd3416cf5c0dfa172e0de83a3935459d2c955ccca120b'],
  ['9'.repeat(7089), 40, 0, 177, '9344fe49a21e02c2ae70341417830fd64e727a90c3dcb8f6c62877d3e18a3997'],
];

module.exports = { coffee, bitmap, vectors };

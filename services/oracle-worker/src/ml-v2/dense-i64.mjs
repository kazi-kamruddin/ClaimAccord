const MAX_I64 = (1n << 63n) - 1n;
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

const magnitude = (integer) => integer < 0n ? -integer : integer;

export function dot(weights, inputs) {
  let total = 0n;
  for (let i = 0; i < weights.length; i++) total += weights[i] * inputs[i];
  return total;
}

function unsignedLeb128(integer) {
  const encoding = [];
  while (integer >= 128) {
    encoding.push((integer % 128) + 128);
    integer = Math.floor(integer / 128);
  }
  encoding.push(integer);
  return encoding;
}

const sizePrefixed = (contents) => [...unsignedLeb128(contents.length), ...contents];
const string = (ascii) => sizePrefixed([...Buffer.from(ascii, "ascii")]);
let kernel;

function denseModule() {
  if (kernel) return kernel;
  const i32 = 0x7f;
  const i64 = 0x7e;
  const beginBlock = 0x02;
  const beginLoop = 0x03;
  const nothing = 0x40;
  const end = 0x0b;
  const branch = 0x0c;
  const branchIf = 0x0d;
  const get = (index) => [0x20, index];
  const set = (index) => [0x21, index];
  const tee = (index) => [0x22, index];
  const i32Const = (value) => [0x41, value];
  const i32Add = 0x6a;
  const i32LessUnsigned = 0x49;
  const i32GreaterEqualUnsigned = 0x4f;
  const i64ConstZero = [0x42, 0x00];
  const i64Load = [0x29, 0x03, 0x00]; // Natural alignment, zero offset.
  const i64Store = [0x37, 0x03, 0x00];
  const i64Add = 0x7c;
  const i64Multiply = 0x7e;
  // Byte offsets are parameters. Weights and output pointers advance
  // in row order, and the input cursor resets at each row.
  const inputStart = 0;
  const inputEnd = 1;
  const weights = 2;
  const output = 3;
  const rowCount = 4;
  const row = 5;
  const cursor = 6;
  const accumulator = 7;
  const step = (local) => [...get(local), ...i32Const(8), i32Add, ...set(local)];
  const body = [
    2, 2, i32, 1, i64, // Two local declarations for row/cursor and accumulator.
    beginBlock, nothing,
      beginLoop, nothing,
        ...get(row), ...get(rowCount), i32GreaterEqualUnsigned, branchIf, 1,
        ...i64ConstZero, ...set(accumulator),
        ...get(inputStart), ...set(cursor),
        beginLoop, nothing,
          ...get(accumulator),
          ...get(cursor), ...i64Load,
          ...get(weights), ...i64Load,
          i64Multiply, i64Add, ...set(accumulator),
          ...step(weights),
          ...get(cursor), ...i32Const(8), i32Add, ...tee(cursor),
          ...get(inputEnd), i32LessUnsigned, branchIf, 0,
        end,
        ...get(output), ...get(accumulator), ...i64Store,
        ...step(output),
        ...get(row), ...i32Const(1), i32Add, ...set(row),
        branch, 0,
      end,
    end,
    end,
  ];
  const section = (id, contents) => [id, ...sizePrefixed(contents)];
  kernel = new WebAssembly.Module(Uint8Array.of(
    0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 5, i32, i32, i32, i32, i32, 0]),
    ...section(3, [1, 0]),
    ...section(5, [1, 0, 1]),
    ...section(7, [2, ...string("memory"), 2, 0, ...string("multiply"), 0, 0]),
    ...section(10, [1, ...sizePrefixed(body)]),
  ));
  return kernel;
}

export function compileDense(weights, accelerate) {
  const unbounded = (inputs) => weights.map((values) => dot(values, inputs));
  if (!accelerate || !littleEndian) return unbounded;

  let maximumRowL1 = 0n;
  for (const row of weights) {
    let l1 = 0n;
    for (const weight of row) l1 += magnitude(weight);
    if (l1 > maximumRowL1) maximumRowL1 = l1;
  }
  if (maximumRowL1 === 0n || maximumRowL1 > MAX_I64) return unbounded;

  const rows = weights.length;
  const columns = weights[0].length;
  const inputStart = rows * columns * 8;
  const outputStart = inputStart + columns * 8;
  const byteCount = outputStart + rows * 8;
  const { memory, multiply } = new WebAssembly.Instance(denseModule()).exports;
  memory.grow(Math.ceil(byteCount / 65_536) - 1);
  const coefficients = new BigInt64Array(memory.buffer, 0, rows * columns);
  for (let i = 0; i < rows; i++) coefficients.set(weights[i], i * columns);
  const inputs = new BigInt64Array(memory.buffer, inputStart, columns);
  const outputs = new BigInt64Array(memory.buffer, outputStart, rows);

  // Each product and every partial sum is bounded in magnitude by
  // max(abs(input)) × sum(abs(row coefficients)). Check this exact bound
  // before storing values in int64 memory. All rescaling is still BigInt.
  const inputLimit = MAX_I64 / maximumRowL1;
  return (values) => {
    if (values.some((value) => magnitude(value) > inputLimit)) return unbounded(values);
    inputs.set(values);
    multiply(inputStart, outputStart, 0, outputStart, rows);
    return outputs;
  };
}

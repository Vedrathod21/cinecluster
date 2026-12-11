import fs from "node:fs";
import path from "node:path";

// Minimal deterministic protobuf encoder for ONNX ModelProto (IR v8, opset 13)
function encodeVarint(value) {
  let v = BigInt(value);
  const out = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function tag(fieldNum, wireType) {
  return encodeVarint((fieldNum << 3) | wireType);
}

function fieldVarint(fieldNum, value) {
  return Buffer.concat([tag(fieldNum, 0), encodeVarint(value)]);
}

function fieldBytes(fieldNum, buf) {
  return Buffer.concat([tag(fieldNum, 2), encodeVarint(buf.length), buf]);
}

function fieldString(fieldNum, str) {
  return fieldBytes(fieldNum, Buffer.from(str, "utf8"));
}

function makeDimValue(val) {
  return fieldVarint(1, val); // TensorShapeProto.Dimension.dim_value = 1
}

function makeDimParam(param) {
  return fieldString(2, param); // TensorShapeProto.Dimension.dim_param = 2
}

function makeValueInfo(name, dims) {
  const shapeDims = dims.map((d) =>
    fieldBytes(1, typeof d === "number" ? makeDimValue(d) : makeDimParam(d))
  );
  const shapeProto = Buffer.concat(shapeDims);
  const tensorTypeProto = Buffer.concat([
    fieldVarint(1, 1), // elem_type = 1 (FLOAT)
    fieldBytes(2, shapeProto), // shape = 2
  ]);
  const typeProto = fieldBytes(1, tensorTypeProto); // tensor_type = 1
  return Buffer.concat([fieldString(1, name), fieldBytes(2, typeProto)]);
}

function makeTensorFloat(name, dims, values) {
  const raw = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    raw.writeFloatLE(values[i], i * 4);
  }
  return Buffer.concat([
    ...dims.map((d) => fieldVarint(1, d)), // dims = 1
    fieldVarint(2, 1), // data_type = 1 (FLOAT)
    fieldString(8, name), // name = 8
    fieldBytes(9, raw), // raw_data = 9
  ]);
}

function makeNode(opType, inputs, outputs, name) {
  return Buffer.concat([
    ...inputs.map((i) => fieldString(1, i)),
    ...outputs.map((o) => fieldString(2, o)),
    fieldString(3, name),
    fieldString(4, opType),
  ]);
}

// Deterministic pseudo-random weights tuned for smooth chromatic neural fields
function detWeights(rows, cols, scale, seed) {
  const arr = [];
  let s = seed >>> 0;
  for (let i = 0; i < rows * cols; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const u = s / 4294967296 - 0.5;
    arr.push(u * 2 * scale);
  }
  return arr;
}

// Input: [N, 6] (x, y, sin(x*pi), cos(y*pi), prompt_bias, time_t)
// Layer 1: 6 -> 16 (MatMul + Add + Tanh)
// Layer 2: 16 -> 16 (MatMul + Add + Tanh)
// Layer 3: 16 -> 3 (MatMul + Add + Sigmoid) -> RGB in [0, 1]
const w1 = detWeights(6, 16, 1.35, 42);
const b1 = detWeights(1, 16, 0.25, 101);
const w2 = detWeights(16, 16, 0.9, 202);
const b2 = detWeights(1, 16, 0.2, 303);
// Map layer 3 toward Cloud Dynasty blue/violet/gold tonal balance
const w3 = [
  -0.6, 0.5, 0.9, 0.8, -0.7, 0.4, 0.6, -0.5, 0.9, -0.4, 0.5, 0.7, -0.6, 0.8, -0.3, 0.5,
  -0.4, 0.6, 0.7, 0.9, -0.5, 0.5, 0.7, -0.4, 0.8, -0.2, 0.6, 0.6, -0.5, 0.7, -0.2, 0.4,
  0.3, 0.8, 0.5, 1.1, -0.2, 0.7, 0.9, 0.2, 0.6, 0.4, 0.8, 0.4, -0.3, 0.9, 0.2, 0.6,
];
// Reshape/transpose-aligned [16, 3]
const w3Flat = [];
for (let r = 0; r < 16; r++) {
  w3Flat.push(w3[r], w3[16 + r], w3[32 + r]);
}
const b3 = [-0.8, -0.55, -0.15];

const initializers = [
  makeTensorFloat("w1", [6, 16], w1),
  makeTensorFloat("b1", [16], b1),
  makeTensorFloat("w2", [16, 16], w2),
  makeTensorFloat("b2", [16], b2),
  makeTensorFloat("w3", [16, 3], w3Flat),
  makeTensorFloat("b3", [3], b3),
];

const nodes = [
  makeNode("MatMul", ["input", "w1"], ["h1"], "mm1"),
  makeNode("Add", ["h1", "b1"], ["h1b"], "add1"),
  makeNode("Tanh", ["h1b"], ["a1"], "act1"),
  makeNode("MatMul", ["a1", "w2"], ["h2"], "mm2"),
  makeNode("Add", ["h2", "b2"], ["h2b"], "add2"),
  makeNode("Tanh", ["h2b"], ["a2"], "act2"),
  makeNode("MatMul", ["a2", "w3"], ["h3"], "mm3"),
  makeNode("Add", ["h3", "b3"], ["h3b"], "add3"),
  makeNode("Sigmoid", ["h3b"], ["output"], "out_sig"),
];

const graphProto = Buffer.concat([
  ...nodes.map((n) => fieldBytes(1, n)), // node = 1
  fieldString(2, "cine_neural_shader_graph"), // name = 2
  ...initializers.map((t) => fieldBytes(5, t)), // initializer = 5
  fieldBytes(11, makeValueInfo("input", ["N", 6])), // input = 11
  fieldBytes(12, makeValueInfo("output", ["N", 3])), // output = 12
]);

const opsetProto = Buffer.concat([
  fieldString(1, ""), // domain = 1
  fieldVarint(2, 13), // version = 2
]);

const modelProto = Buffer.concat([
  fieldVarint(1, 8), // ir_version = 1
  fieldString(2, "CINECLUSTER"), // producer_name = 2
  fieldString(3, "0.2.0"), // producer_version = 3
  fieldBytes(7, graphProto), // graph = 7
  fieldBytes(8, opsetProto), // opset_import = 8
]);

const outDir = path.resolve("models");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "cine_neural_shader.onnx");
fs.writeFileSync(outFile, modelProto);
console.log("Wrote ONNX model:", outFile, modelProto.length, "bytes");

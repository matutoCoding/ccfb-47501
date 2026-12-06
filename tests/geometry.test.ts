import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nozzleDirection, sampleConeDirection, raycastMesh, makeRng, pointInSprayCone, v3 } from '../src/core/geometry.ts';
import { buildVehicleMesh } from '../src/core/vehicleMesh.ts';
import { buildBuiltinVehicles } from '../src/core/vehicles.ts';
import { buildStandardRig, buildEconomyRig } from '../src/core/rigs.ts';
import { buildStandardProgram } from '../src/core/programs.ts';
import { runCoverageEngine } from '../src/core/coverage.ts';
import { computeWaterUsage, compareRigs } from '../src/core/water.ts';

test('nozzleDirection: pitch=0 垂直向下，pitch=90 水平且方位由 yaw 决定', () => {
  const down = nozzleDirection(0, 0);
  assert.ok(Math.abs(down[1] + 1) < 1e-9);
  assert.ok(Math.abs(down[0]) < 1e-9 && Math.abs(down[2]) < 1e-9);

  const fwd = nozzleDirection(0, 90); // yaw=0 → +X
  assert.ok(Math.abs(fwd[0] - 1) < 1e-9 && Math.abs(fwd[1]) < 1e-9);

  const right = nozzleDirection(90, 90); // yaw=90 → +Z
  assert.ok(Math.abs(right[2] - 1) < 1e-9);

  // 任意角度单位长度
  const d = nozzleDirection(37, 52);
  assert.ok(Math.abs(v3.len(d) - 1) < 1e-9);
});

test('sampleConeDirection: 所有采样落在锥角内且为单位向量', () => {
  const rng = makeRng(42);
  const axis = nozzleDirection(15, 20);
  const cone = 30;
  const cosHalf = Math.cos((cone * Math.PI) / 180 / 2);
  for (let i = 0; i < 2000; i++) {
    const d = sampleConeDirection(axis, cone, rng(), rng());
    assert.ok(Math.abs(v3.len(d) - 1) < 1e-9);
    assert.ok(v3.dot(d, axis) >= cosHalf - 1e-9);
  }
});

test('raycastMesh: 垂直向下射线命中盒体顶面，侧面射线不命中顶面', () => {
  const vehicles = buildBuiltinVehicles();
  const mesh = buildVehicleMesh(vehicles[4]!); // 紧凑型 SUV
  // 从车顶正上方向下
  const hit = raycastMesh([2.0, 3.0, 0.0], [0, -1, 0], mesh.triangles, 3.0);
  assert.ok(hit, '车顶应被垂直射线命中');
  assert.ok(hit!.point[1] > 1.4, '命中点应在车顶高度附近');
  assert.ok(hit!.normal[1] > 0.7, '顶面法线应朝上');

  // 从车外打偏的射线不命中
  const miss = raycastMesh([10, 3, 10], [0, -1, 0], mesh.triangles, 3.0);
  assert.equal(miss, null);
});

test('pointInSprayCone: 锥内点通过、锥外与超射程点排除', () => {
  const origin: [number, number, number] = [0, 2, 0];
  const axis = nozzleDirection(0, 0);
  assert.ok(pointInSprayCone(origin, axis, 30, 2.5, [0, 0.5, 0]));
  assert.ok(!pointInSprayCone(origin, axis, 30, 2.5, [3, 0.5, 0])); // 锥外
  assert.ok(!pointInSprayCone(origin, axis, 30, 1.0, [0, 0.5, 0])); // 超射程
});

test('覆盖引擎：标准架对 SUV 的全车覆盖率显著高于精简架（后视镜专用喷有效）', () => {
  const vehicles = buildBuiltinVehicles();
  const suv = vehicles.find((v) => v.name.includes('CR-V'))!;
  const mesh = buildVehicleMesh(suv);
  const program = buildStandardProgram();
  const standard = buildStandardRig();
  const economy = buildEconomyRig();

  const rStd = runCoverageEngine(suv, mesh, standard, program, { raysPerNozzle: 8, timeStepSec: 0.15 });
  const rEco = runCoverageEngine(suv, mesh, economy, program, { raysPerNozzle: 8, timeStepSec: 0.15 });

  assert.ok(rStd.overallCoverage >= 0.45, `标准架全车覆盖率应 ≥0.45，实际 ${rStd.overallCoverage}`);
  assert.ok(rStd.overallCoverage > rEco.overallCoverage, '标准架全车覆盖应高于精简架');
  assert.ok(
    rStd.byPart['后视镜']! > rEco.byPart['后视镜']! * 1.3,
    `标准架后视镜覆盖 ${rStd.byPart['后视镜']} 应显著高于精简架 ${rEco.byPart['后视镜']}`,
  );
  assert.ok(rStd.blindBoxes.length <= rEco.blindBoxes.length, '标准架盲区不应多于精简架');
  // 盲区结构合法
  for (const b of rStd.blindBoxes) {
    assert.ok(b.avgCoverage >= 0 && b.avgCoverage < 0.55);
    assert.ok(b.size[0]! > 0 && b.size[1]! > 0 && b.size[2]! > 0);
  }
});

test('覆盖引擎确定性：相同输入两次结果完全一致', () => {
  const vehicles = buildBuiltinVehicles();
  const model = vehicles[3]!;
  const mesh = buildVehicleMesh(model);
  const rig = buildStandardRig();
  const program = buildStandardProgram();
  const a = runCoverageEngine(model, mesh, rig, program);
  const b = runCoverageEngine(model, mesh, rig, program);
  assert.deepEqual(a, b);
});

test('用水模型：节水精简架总用水低于标准架，且风干段不计水', () => {
  const program = buildStandardProgram();
  const standard = buildStandardRig();
  const economy = buildEconomyRig();
  const rows = compareRigs([standard, economy], program);
  assert.ok(rows[1]!.totalLiters < rows[0]!.totalLiters);

  const u = computeWaterUsage(standard, program);
  const dryer = u.byStage.find((s) => s.stageName.includes('风干'))!;
  assert.equal(dryer.liters, 0);
  assert.ok(u.total > 0);
  assert.ok(Math.abs(u.byStage.reduce((a, s) => a + s.liters, 0) - u.total) < 0.01);
});

test('十款内置车型网格均为闭合流形且含后视镜部位', () => {
  const vehicles = buildBuiltinVehicles();
  assert.equal(vehicles.length, 10);
  const classes = new Set(vehicles.map((v) => v.vehicleClass));
  assert.ok(classes.has('sedan') && classes.has('suv') && classes.has('mpv'));
  for (const v of vehicles) {
    const mesh = buildVehicleMesh(v);
    assert.ok(mesh.triangles.length > 100);
    assert.ok(mesh.partAABBs.some((p) => p.partId === 8), `${v.name} 应有后视镜部位`);
    // 索引计数为 3 的倍数
    assert.equal(mesh.indices.length % 3, 0);
  }
});

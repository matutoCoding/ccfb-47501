import type { GantryRack, VehicleSpec } from '../sim/types';
import { buildVehicleMesh } from '../sim/vehicle';
import { nozzleDirection, nozzleWorldPosition } from '../sim/nozzle';

export interface PreviewCanvas {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** 绑定尺寸变化回调(画布尺寸在首帧可能仍为 0,需在拿到数据后绑定) */
  onResize: (fn: () => void) => void;
}

export function createPreviewCanvas(host: HTMLElement): PreviewCanvas {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  host.replaceChildren(canvas);
  const ctx = canvas.getContext('2d')!;
  let resizeFn: (() => void) | null = null;
  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(50, host.clientWidth * dpr);
    canvas.height = Math.max(50, host.clientHeight * dpr);
    resizeFn?.();
  };
  resize();
  new ResizeObserver(resize).observe(host);
  return {
    canvas,
    ctx,
    onResize: (fn) => {
      resizeFn = fn;
      resize();
    },
  };
}

interface Projector {
  x: (wx: number) => number;
  y: (wy: number) => number;
}

function makeProjector(
  pc: PreviewCanvas,
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  pad = 26,
): Projector {
  const w = pc.canvas.width;
  const h = pc.canvas.height;
  const sx = (w - pad * 2) / (bounds.maxX - bounds.minX);
  const sy = (h - pad * 2) / (bounds.maxY - bounds.minY);
  const s = Math.min(sx, sy);
  const ox = (w - s * (bounds.maxX - bounds.minX)) / 2;
  const oy = (h - s * (bounds.maxY - bounds.minY)) / 2;
  return {
    x: (wx) => ox + (wx - bounds.minX) * s,
    y: (wy) => h - (oy + (wy - bounds.minY) * s),
  };
}

function drawVehicleSilhouette(
  pc: PreviewCanvas,
  vehicle: VehicleSpec,
  proj: Projector,
  view: 'side' | 'front',
): void {
  const mesh = buildVehicleMesh(vehicle);
  const ctx = pc.ctx;
  ctx.beginPath();
  const idx = mesh.indices;
  const pos = mesh.positions;
  let started = false;
  for (let i = 0; i < idx.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const vi = idx[i + k];
      const wx = pos[vi * 3];
      const wy = pos[vi * 3 + 1];
      const wz = pos[vi * 3 + 2];
      // 只画靠近观察侧的三角,避免背面线条干扰
      if (view === 'side' && wz < -0.02) continue;
      if (view === 'front') {
        // 正视图取车中部截面附近的点
        if (Math.abs(wx - vehicle.length * 0.35) > vehicle.length * 0.4) continue;
      }
      const px = proj.x(view === 'side' ? wx : wz);
      const py = proj.y(wy);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
  }
  ctx.strokeStyle = 'rgba(125,180,255,0.85)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 参数化轮廓叠加(侧视:车顶折线;正视:截面)
  ctx.strokeStyle = 'rgba(43,217,168,0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (view === 'side') {
    vehicle.profile.forEach((st, i) => {
      const px = proj.x(st.x);
      const py = proj.y(st.topY);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
  } else {
    const st = vehicle.profile[Math.min(3, vehicle.profile.length - 1)];
    const pts: [number, number][] = [
      [-st.halfWidth, st.bottomY],
      [st.halfWidth, st.bottomY],
      [st.halfWidth, st.topY - st.shoulderR],
      [st.halfWidth - st.shoulderR, st.topY],
      [-st.halfWidth + st.shoulderR, st.topY],
      [-st.halfWidth, st.topY - st.shoulderR],
      [-st.halfWidth, st.bottomY],
    ];
    pts.forEach(([z, y], i) => {
      const px = proj.x(z);
      const py = proj.y(y);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
  }
  ctx.stroke();
}

function drawNozzles(
  pc: PreviewCanvas,
  rack: GantryRack,
  proj: Projector,
  view: 'side' | 'front',
): void {
  const ctx = pc.ctx;
  const kindColor: Record<string, string> = {
    高压水: '#7db4ff',
    泡沫: '#f2f6ef',
    预洗水: '#7fe0b8',
    风干: '#ffb86b',
  };
  for (const n of rack.nozzles) {
    if (view === 'side' && n.rail !== 'top' && Math.abs(n.xOffset) > 0.2) {
      // 侧视图保留全部,但用淡色画侧架
    }
    const p = nozzleWorldPosition(rack, n);
    const d = nozzleDirection(n);
    const tip = [p[0] + d[0] * 1.2, p[1] + d[1] * 1.2, p[2] + d[2] * 1.2] as const;
    const px = proj.x(view === 'side' ? p[0] : p[2]);
    const py = proj.y(p[1]);
    const tx = proj.x(view === 'side' ? tip[0] : tip[2]);
    const ty = proj.y(tip[1]);
    const color = kindColor[n.kind] ?? '#aaa';
    ctx.globalAlpha = n.enabled ? 0.95 : 0.25;
    ctx.strokeStyle = color;
    ctx.lineWidth = n.rail === 'top' ? 1.6 : 1.1;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, n.rail === 'top' ? 3.2 : 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawFrame(
  pc: PreviewCanvas,
  rack: GantryRack,
  proj: Projector,
  view: 'side' | 'front',
): void {
  const ctx = pc.ctx;
  ctx.strokeStyle = 'rgba(220,225,235,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (view === 'side') {
    ctx.moveTo(proj.x(-0.9), proj.y(rack.topY));
    ctx.lineTo(proj.x(0.9), proj.y(rack.topY));
  } else {
    ctx.moveTo(proj.x(-rack.sideZ), proj.y(0.05));
    ctx.lineTo(proj.x(-rack.sideZ), proj.y(rack.sideTopY));
    ctx.moveTo(proj.x(rack.sideZ), proj.y(0.05));
    ctx.lineTo(proj.x(rack.sideZ), proj.y(rack.sideTopY));
    ctx.moveTo(proj.x(-rack.sideZ), proj.y(rack.topY));
    ctx.lineTo(proj.x(rack.sideZ), proj.y(rack.topY));
  }
  ctx.stroke();
}

export function drawRackPreview(
  side: PreviewCanvas,
  front: PreviewCanvas,
  rack: GantryRack,
  vehicleId: string,
  vehicles: VehicleSpec[],
): void {
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? vehicles[0];
  if (!vehicle) return;

  const draw = (pc: PreviewCanvas, view: 'side' | 'front') => {
    const ctx = pc.ctx;
    ctx.clearRect(0, 0, pc.canvas.width, pc.canvas.height);
    const horizontalSpan = view === 'side'
      ? { min: -1, max: vehicle.length + 0.4 }
      : { min: -rack.sideZ - 0.2, max: rack.sideZ + 0.2 };
    const proj = makeProjector(pc, {
      minX: horizontalSpan.min,
      maxX: horizontalSpan.max,
      minY: 0,
      maxY: rack.topY + 0.25,
    });
    // 地面
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(proj.x(horizontalSpan.min), proj.y(0));
    ctx.lineTo(proj.x(horizontalSpan.max), proj.y(0));
    ctx.stroke();
    drawVehicleSilhouette(pc, vehicle, proj, view);
    drawFrame(pc, rack, proj, view);
    drawNozzles(pc, rack, proj, view);
    ctx.fillStyle = 'rgba(180,190,205,0.8)';
    ctx.font = `${13 * Math.min(2, window.devicePixelRatio)}px sans-serif`;
    ctx.fillText(view === 'side' ? '侧视图(x-y,车头在右)' : '正视图(z-y)', 12, 20);
  };
  draw(side, 'side');
  draw(front, 'front');
}

import { useState, useEffect, useRef, useCallback } from "react";

const G = 6.6743e-11;
const M_SUN = 1.98892e30;
const M_EARTH = 5.97219e24;
const AU = 1.496e11;
const DAY = 86400;
const DT = 0.1 * DAY;        // smaller timestep for accuracy with reduced softening
const VIEW_AU = 3.5;
const KILL_SUN = 0.015 * AU;  // ~Sun's real Roche limit
const CLOSE_THRESHOLD = 0.05 * AU;
const EARTH_HIT = 0.003 * AU; // ~450,000 km, ~visual size on screen
const COLLISION_DIST = 0.008 * AU; // tighter collisions

function computeAccel(x, y, ex, ey) {
const softSun = 0.005 * AU;   // just above Sun's real radius
const softEarth = 0.001 * AU; // small, prevents numerical blow-up only
const rS2 = x * x + y * y + softSun * softSun;
const rS = Math.sqrt(rS2);
const aS = -G * M_SUN / (rS * rS * rS);
let ax = aS * x, ay = aS * y;
const dx = x - ex, dy = y - ey;
const rE2 = dx * dx + dy * dy + softEarth * softEarth;
const rE = Math.sqrt(rE2);
const aE = -G * M_EARTH / (rE * rE * rE);
return [ax + aE * dx, ay + aE * dy];
}

function rk4Step(x, y, vx, vy, ex, ey, dt) {
const [a1x, a1y] = computeAccel(x, y, ex, ey);
const k2vx = vx + .5 * dt * a1x, k2vy = vy + .5 * dt * a1y;
const [a2x, a2y] = computeAccel(x + .5 * dt * vx, y + .5 * dt * vy, ex, ey);
const k3vx = vx + .5 * dt * a2x, k3vy = vy + .5 * dt * a2y;
const [a3x, a3y] = computeAccel(x + .5 * dt * k2vx, y + .5 * dt * k2vy, ex, ey);
const k4vx = vx + dt * a3x, k4vy = vy + dt * a3y;
const [a4x, a4y] = computeAccel(x + dt * k3vx, y + dt * k3vy, ex, ey);
return {
	x: x + (dt / 6) * (vx + 2 * k2vx + 2 * k3vx + k4vx),
	y: y + (dt / 6) * (vy + 2 * k2vy + 2 * k3vy + k4vy),
	vx: vx + (dt / 6) * (a1x + 2 * a2x + 2 * a3x + a4x),
	vy: vy + (dt / 6) * (a1y + 2 * a2y + 2 * a3y + a4y),
};
}

function getEarthPos(day) {
const angle = (day / 365.25) * 2 * Math.PI;
return { ex: AU * Math.cos(angle), ey: AU * Math.sin(angle) };
}

function seededRandom(seed) {
let s = seed;
return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

function gaussRand() {
const u1 = Math.random() || 1e-15, u2 = Math.random();
return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export default function OrbitalSim() {
const canvasRef = useRef(null);
const asteroidsRef = useRef([]);
const earthRef = useRef({ ex: AU, ey: 0 });
const earthTrailRef = useRef([{ x: AU, y: 0 }]);
const dragRef = useRef(null);
const animRef = useRef(null);
const dayRef = useRef(0);
const effectsRef = useRef([]);
const earthFlashRef = useRef(0);
const shakeRef = useRef({ x: 0, y: 0, t: 0 });
const [, forceRender] = useState(0);
const [stats, setStats] = useState({ total: 0, close: 0, closest: null, impacts: 0, collisions: 0 });
const [mcCount, setMcCount] = useState(50);
const sizeRef = useRef({ w: 700, h: 700 });
const lastLaunchRef = useRef(null);
const batchRef = useRef(0);
const statsRef = useRef({ impacts: 0, collisions: 0 });

const getScale = useCallback(() => sizeRef.current.w / (2 * VIEW_AU * AU), []);

const toWorld = useCallback((px, py) => {
	const { w, h } = sizeRef.current;
	const s = getScale();
	return [(px - w / 2) / s, -(py - h / 2) / s];
}, [getScale]);

const toScreen = useCallback((x, y) => {
	const { w, h } = sizeRef.current;
	const s = getScale();
	const shake = shakeRef.current;
	return [w / 2 + x * s + shake.x, h / 2 - y * s + shake.y];
}, [getScale]);

const getCanvasPos = useCallback((e) => {
	const canvas = canvasRef.current;
	const rect = canvas.getBoundingClientRect();
	const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
	const cx = e.touches ? e.touches[0].clientX : e.clientX;
	const cy = e.touches ? e.touches[0].clientY : e.clientY;
	return [(cx - rect.left) * sx, (cy - rect.top) * sy];
}, []);

const addExplosion = useCallback((wx, wy, type) => {
	const particles = [];
	const count = type === "earth" ? 30 : type === "collision" ? 20 : 12;
	const speed = type === "earth" ? 6 : type === "collision" ? 4 : 2.5;
	const life = type === "earth" ? 50 : type === "collision" ? 35 : 25;
	for (let i = 0; i < count; i++) {
	const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
	const spd = speed * (0.5 + Math.random());
	particles.push({ x: 0, y: 0, vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd, size: 1 + Math.random() * 2 });
	}
	effectsRef.current.push({ wx, wy, particles, life, maxLife: life, type });
}, []);

const addDebris = useCallback((wx, wy, vx, vy) => {
	const count = 3 + Math.floor(Math.random() * 3);
	for (let i = 0; i < count; i++) {
	const angle = Math.random() * Math.PI * 2;
	const spd = 3000 + Math.random() * 8000;
	asteroidsRef.current.push({
		x: wx, y: wy,
		vx: vx * 0.3 + Math.cos(angle) * spd,
		vy: vy * 0.3 + Math.sin(angle) * spd,
		trail: [{ x: wx, y: wy }],
		minDist: 1e30, alive: true,
		hue: 15 + Math.random() * 20,
		wasClose: false, isDebris: true,
		id: Math.random(),
	});
	}
}, []);

const spawnAsteroid = useCallback((wx, wy, vx, vy, hue, batch) => {
	asteroidsRef.current.push({
	x: wx, y: wy, vx, vy,
	trail: [{ x: wx, y: wy }],
	minDist: 1e30, alive: true,
	hue: hue ?? Math.random() * 360,
	wasClose: false, isDebris: false,
	batch: batch ?? -1,
	id: Math.random(),
	});
}, []);

const handleDown = useCallback((e) => {
	e.preventDefault();
	const [px, py] = getCanvasPos(e);
	dragRef.current = { startPx: px, startPy: py, curPx: px, curPy: py };
	forceRender(n => n + 1);
}, [getCanvasPos]);

const handleMove = useCallback((e) => {
	if (!dragRef.current) return;
	e.preventDefault();
	const [px, py] = getCanvasPos(e);
	dragRef.current.curPx = px;
	dragRef.current.curPy = py;
	forceRender(n => n + 1);
}, [getCanvasPos]);

const handleUp = useCallback((e) => {
	if (!dragRef.current) return;
	e.preventDefault();
	const d = dragRef.current;
	const [wx, wy] = toWorld(d.startPx, d.startPy);
	const scale = getScale();
	const velScale = 0.02;
	const vx = ((d.curPx - d.startPx) / scale) / DAY * velScale;
	const vy = -((d.curPy - d.startPy) / scale) / DAY * velScale;
	spawnAsteroid(wx, wy, vx, vy);
	lastLaunchRef.current = { wx, wy, vx, vy };
	dragRef.current = null;
	forceRender(n => n + 1);
}, [toWorld, getScale, spawnAsteroid]);

const launchMonteCarlo = useCallback(() => {
	const last = lastLaunchRef.current;
	if (!last) return;
	const posSigma = 0.02 * AU;
	const velSigma = 500;
	batchRef.current++;
	const batch = batchRef.current;
	for (let i = 0; i < mcCount; i++) {
	spawnAsteroid(
		last.wx + posSigma * gaussRand(),
		last.wy + posSigma * gaussRand(),
		last.vx + velSigma * gaussRand(),
		last.vy + velSigma * gaussRand(),
		30 + Math.random() * 30,
		batch
	);
	}
	forceRender(n => n + 1);
}, [mcCount, spawnAsteroid]);

const clearAll = useCallback(() => {
	asteroidsRef.current = [];
	effectsRef.current = [];
	earthRef.current = { ex: AU, ey: 0 };
	earthTrailRef.current = [{ x: AU, y: 0 }];
	dayRef.current = 0;
	shakeRef.current = { x: 0, y: 0, t: 0 };
	lastLaunchRef.current = null;
	statsRef.current = { impacts: 0, collisions: 0 };
	setStats({ total: 0, close: 0, closest: null, impacts: 0, collisions: 0 });
	forceRender(n => n + 1);
}, []);

// Physics
useEffect(() => {
	const step = () => {
	for (let substep = 0; substep < 2; substep++) {
	const newE = getEarthPos(dayRef.current);
	earthRef.current = newE;
	earthTrailRef.current.push({ x: newE.ex, y: newE.ey });
	if (earthTrailRef.current.length > 2000) earthTrailRef.current.shift();
	dayRef.current += DT / DAY;

	let closestOverall = null;
	let closeCount = 0;
	const alive = asteroidsRef.current.filter(a => a.alive);

	for (const ast of asteroidsRef.current) {
		if (!ast.alive) continue;
		const r = rk4Step(ast.x, ast.y, ast.vx, ast.vy, newE.ex, newE.ey, DT);
		ast.x = r.x; ast.y = r.y; ast.vx = r.vx; ast.vy = r.vy;
		ast.trail.push({ x: r.x, y: r.y });
		if (ast.trail.length > 300) ast.trail.shift();

		const dx = r.x - newE.ex, dy = r.y - newE.ey;
		const dist = Math.sqrt(dx * dx + dy * dy);
		if (dist < ast.minDist) ast.minDist = dist;

		// Earth close approach flash
		if (dist < CLOSE_THRESHOLD && !ast.wasClose) {
		ast.wasClose = true;
		earthFlashRef.current = Math.max(earthFlashRef.current, 15);
		}

		// Earth impact
		if (dist < EARTH_HIT) {
		ast.alive = false;
		addExplosion(newE.ex, newE.ey, "earth");
		shakeRef.current = { x: 0, y: 0, t: 30 };
		earthFlashRef.current = 40;
		statsRef.current.impacts++;
		if (!ast.isDebris && asteroidsRef.current.length < 400) addDebris(r.x, r.y, r.vx, r.vy);
		continue;
		}

		if (ast.minDist < CLOSE_THRESHOLD) closeCount++;
		if (!closestOverall || ast.minDist < closestOverall) closestOverall = ast.minDist;

		const distSun = Math.sqrt(r.x * r.x + r.y * r.y);
		const speed = Math.sqrt(r.vx * r.vx + r.vy * r.vy);
		if (isNaN(r.x) || isNaN(r.y) || speed > 1e7) {
		ast.alive = false;
		} else if (distSun < KILL_SUN) {
		ast.alive = false;
		addExplosion(r.x, r.y, "sun");
		if (!ast.isDebris && asteroidsRef.current.length < 400) addDebris(r.x, r.y, r.vx, r.vy);
		} else if (distSun > 8 * AU) {
		ast.alive = false;
		}
	}

	// Asteroid-asteroid collisions (skip debris-debris)
	if (alive.length < 500) {
		for (let i = 0; i < alive.length; i++) {
		if (!alive[i].alive || alive[i].isDebris) continue;
		for (let j = i + 1; j < alive.length; j++) {
			if (!alive[j].alive || alive[j].isDebris) continue;
			if (alive[i].batch >= 0 && alive[i].batch === alive[j].batch) continue;
			const dx = alive[i].x - alive[j].x;
			const dy = alive[i].y - alive[j].y;
			const d2 = dx * dx + dy * dy;
			if (d2 < COLLISION_DIST * COLLISION_DIST) {
			const mx = (alive[i].x + alive[j].x) / 2;
			const my = (alive[i].y + alive[j].y) / 2;
			const mvx = (alive[i].vx + alive[j].vx) / 2;
			const mvy = (alive[i].vy + alive[j].vy) / 2;
			alive[i].alive = false;
			alive[j].alive = false;
			addExplosion(mx, my, "collision");
			if (asteroidsRef.current.length < 400) addDebris(mx, my, mvx, mvy);
			statsRef.current.collisions++;
			break;
			}
		}
		}
	}

	} // end substep loop

	// Screen shake
	if (shakeRef.current.t > 0) {
		const intensity = (shakeRef.current.t / 30) * 8;
		shakeRef.current.x = (Math.random() - 0.5) * intensity;
		shakeRef.current.y = (Math.random() - 0.5) * intensity;
		shakeRef.current.t--;
	} else {
		shakeRef.current.x = 0;
		shakeRef.current.y = 0;
	}

	if (earthFlashRef.current > 0) earthFlashRef.current--;

	// Update effects
	for (const fx of effectsRef.current) {
		fx.life--;
		for (const p of fx.particles) {
		p.x += p.vx;
		p.y += p.vy;
		p.vx *= 0.94;
		p.vy *= 0.94;
		}
	}
	effectsRef.current = effectsRef.current.filter(f => f.life > 0);

	// Garbage collect
	asteroidsRef.current = asteroidsRef.current.filter(a => a.alive || a.trail.length > 0);
	for (const ast of asteroidsRef.current) {
		if (!ast.alive) ast.trail.splice(0, 10);
	}

	setStats({
		total: asteroidsRef.current.filter(a => a.alive).length,
		close: closeCount,
		closest: closestOverall,
		impacts: statsRef.current.impacts,
		collisions: statsRef.current.collisions,
	});
	forceRender(n => n + 1);
	animRef.current = requestAnimationFrame(step);
	};
	animRef.current = requestAnimationFrame(step);
	return () => { if (animRef.current) cancelAnimationFrame(animRef.current); };
}, [addExplosion, addDebris]);

// Render
useEffect(() => {
	const canvas = canvasRef.current;
	if (!canvas) return;
	const ctx = canvas.getContext("2d");
	const w = canvas.width, h = canvas.height;
	sizeRef.current = { w, h };
	const scale = getScale();

	ctx.fillStyle = "#06060f";
	ctx.fillRect(0, 0, w, h);

	const starRng = seededRandom(99);
	for (let i = 0; i < 150; i++) {
	ctx.fillStyle = `rgba(255,255,255,${0.06 + starRng() * 0.2})`;
	ctx.fillRect(starRng() * w, starRng() * h, 1, 1);
	}

	const [ox, oy] = toScreen(0, 0);
	for (let r = 1; r <= 3; r++) {
	ctx.strokeStyle = "rgba(255,255,255,0.05)";
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.arc(ox, oy, r * AU * scale, 0, 2 * Math.PI);
	ctx.stroke();
	ctx.fillStyle = "rgba(255,255,255,0.12)";
	ctx.font = "10px sans-serif";
	ctx.fillText(`${r} AU`, ox + r * AU * scale + 3, oy - 3);
	}

	// Sun
	const sunGrad = ctx.createRadialGradient(ox, oy, 0, ox, oy, 22);
	sunGrad.addColorStop(0, "rgba(255,248,220,1)");
	sunGrad.addColorStop(0.3, "rgba(255,215,0,0.8)");
	sunGrad.addColorStop(0.7, "rgba(255,160,0,0.2)");
	sunGrad.addColorStop(1, "rgba(255,120,0,0)");
	ctx.fillStyle = sunGrad;
	ctx.beginPath(); ctx.arc(ox, oy, 22, 0, 2 * Math.PI); ctx.fill();

	// Explosion effects
	for (const fx of effectsRef.current) {
	const [fxs, fys] = toScreen(fx.wx, fx.wy);
	const alpha = fx.life / fx.maxLife;
	const colors = {
		sun: [`255,${Math.floor(150 + 105 * alpha)},0`, `255,200,50`, `255,100,0`],
		earth: [`255,${Math.floor(60 + 60 * alpha)},${Math.floor(60 * alpha)}`, `255,80,40`, `200,0,0`],
		collision: [`200,200,255`, `150,180,255`, `100,100,200`],
	};
	const c = colors[fx.type] || colors.sun;
	for (const p of fx.particles) {
		ctx.fillStyle = `rgba(${c[0]},${alpha * 0.9})`;
		ctx.beginPath();
		ctx.arc(fxs + p.x, fys + p.y, p.size * alpha + 0.5, 0, 2 * Math.PI);
		ctx.fill();
	}
	const glowR = (fx.type === "earth" ? 50 : 25) * alpha + 5;
	const glow = ctx.createRadialGradient(fxs, fys, 0, fxs, fys, glowR);
	glow.addColorStop(0, `rgba(${c[1]},${alpha * 0.5})`);
	glow.addColorStop(1, `rgba(${c[2]},0)`);
	ctx.fillStyle = glow;
	ctx.beginPath(); ctx.arc(fxs, fys, glowR, 0, 2 * Math.PI); ctx.fill();
	}

	// Earth orbit trail
	const et = earthTrailRef.current;
	ctx.strokeStyle = "rgba(70,130,255,0.08)";
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (let i = 0; i < et.length; i++) {
	const [px, py] = toScreen(et[i].x, et[i].y);
	i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
	}
	ctx.stroke();

	// Earth
	const eState = earthRef.current;
	const [ex, ey] = toScreen(eState.ex, eState.ey);
	const flashAlpha = earthFlashRef.current / 40;

	// Earth impact flash
	if (flashAlpha > 0) {
	const flashR = 25 + (1 - flashAlpha) * 60;
	const flashGrad = ctx.createRadialGradient(ex, ey, 0, ex, ey, flashR);
	flashGrad.addColorStop(0, `rgba(255,50,30,${flashAlpha * 0.6})`);
	flashGrad.addColorStop(0.4, `rgba(255,30,10,${flashAlpha * 0.3})`);
	flashGrad.addColorStop(1, `rgba(200,0,0,0)`);
	ctx.fillStyle = flashGrad;
	ctx.beginPath(); ctx.arc(ex, ey, flashR, 0, 2 * Math.PI); ctx.fill();
	}

	// Close approach zone
	const threshPx = CLOSE_THRESHOLD * scale;
	ctx.strokeStyle = `rgba(255,60,60,${0.1 + flashAlpha * 0.3})`;
	ctx.lineWidth = 1;
	ctx.setLineDash([3, 3]);
	ctx.beginPath(); ctx.arc(ex, ey, threshPx, 0, 2 * Math.PI); ctx.stroke();
	ctx.setLineDash([]);

	ctx.fillStyle = "rgba(68,136,255,0.15)";
	ctx.beginPath(); ctx.arc(ex, ey, 14, 0, 2 * Math.PI); ctx.fill();
	ctx.fillStyle = flashAlpha > 0.3 ? `rgba(255,${Math.floor(100 * (1 - flashAlpha))},${Math.floor(50 * (1 - flashAlpha))},1)` : "#4488ff";
	ctx.beginPath(); ctx.arc(ex, ey, 5, 0, 2 * Math.PI); ctx.fill();
	ctx.fillStyle = "#4488ff99";
	ctx.font = "11px sans-serif";
	ctx.fillText("Earth", ex + 10, ey - 8);

	// Asteroids
	for (const ast of asteroidsRef.current) {
	const close = ast.minDist < CLOSE_THRESHOLD;
	const baseHue = close ? 0 : ast.isDebris ? 30 : ast.hue;
	const baseSat = close ? "80%" : ast.isDebris ? "50%" : "55%";
	const baseLight = close ? "55%" : ast.isDebris ? "45%" : "50%";

	const trail = ast.trail;
	const len = trail.length;
	if (len > 2) {
		const fadeStart = Math.max(0, len - 200);
		ctx.strokeStyle = `hsla(${baseHue},${baseSat},${baseLight},${ast.alive ? 0.3 : 0.1})`;
		ctx.lineWidth = ast.isDebris ? 0.6 : 1;
		ctx.beginPath();
		for (let i = fadeStart; i < len; i++) {
		const [px, py] = toScreen(trail[i].x, trail[i].y);
		i === fadeStart ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
		}
		ctx.stroke();
	}

	if (ast.alive && len > 0) {
		const [px, py] = toScreen(ast.x, ast.y);
		const sz = ast.isDebris ? 1.5 : 3;
		ctx.fillStyle = `hsla(${baseHue},${baseSat},${baseLight},0.9)`;
		ctx.beginPath(); ctx.arc(px, py, sz, 0, 2 * Math.PI); ctx.fill();
		if (close) {
		ctx.fillStyle = "rgba(255,60,60,0.12)";
		ctx.beginPath(); ctx.arc(px, py, 8, 0, 2 * Math.PI); ctx.fill();
		}
	}
	}

	// Drag arrow
	if (dragRef.current) {
	const d = dragRef.current;
	const dpx = d.curPx - d.startPx, dpy = d.curPy - d.startPy;
	const dragDist = Math.sqrt(dpx * dpx + dpy * dpy);
	ctx.strokeStyle = "rgba(255,255,255,0.5)";
	ctx.lineWidth = 2;
	ctx.setLineDash([6, 4]);
	ctx.beginPath(); ctx.moveTo(d.startPx, d.startPy); ctx.lineTo(d.curPx, d.curPy); ctx.stroke();
	ctx.setLineDash([]);
	if (dragDist > 10) {
		const angle = Math.atan2(dpy, dpx);
		ctx.fillStyle = "rgba(255,255,255,0.5)";
		ctx.beginPath();
		ctx.moveTo(d.curPx, d.curPy);
		ctx.lineTo(d.curPx - 10 * Math.cos(angle - 0.3), d.curPy - 10 * Math.sin(angle - 0.3));
		ctx.lineTo(d.curPx - 10 * Math.cos(angle + 0.3), d.curPy - 10 * Math.sin(angle + 0.3));
		ctx.fill();
	}
	ctx.fillStyle = "rgba(255,255,255,0.4)";
	ctx.beginPath(); ctx.arc(d.startPx, d.startPy, 4, 0, 2 * Math.PI); ctx.fill();
	const speed = (dragDist * 0.02 / scale / DAY / 1000).toFixed(1);
	ctx.fillStyle = "rgba(255,255,255,0.6)";
	ctx.font = "12px monospace";
	ctx.fillText(`${speed} km/s`, d.curPx + 12, d.curPy - 8);
	}

	// HUD
	ctx.fillStyle = "rgba(255,255,255,0.6)";
	ctx.font = "13px monospace";
	ctx.fillText(`Day ${Math.floor(dayRef.current)}`, 12, 24);
	ctx.fillText(`Active: ${stats.total}`, 12, 42);
	if (stats.closest !== null) ctx.fillText(`Closest: ${(stats.closest / AU).toFixed(4)} AU`, 12, 60);
	ctx.fillStyle = stats.close > 0 ? "rgba(255,100,100,0.8)" : "rgba(100,255,100,0.8)";
	ctx.fillText(`Close: ${stats.close}`, 12, 78);
	if (stats.impacts > 0) {
	ctx.fillStyle = "rgba(255,50,30,0.9)";
	ctx.fillText(`Impacts: ${stats.impacts}`, 12, 96);
	}
	if (stats.collisions > 0) {
	ctx.fillStyle = "rgba(150,180,255,0.8)";
	ctx.fillText(`Collisions: ${stats.collisions}`, 12, stats.impacts > 0 ? 114 : 96);
	}

	if (asteroidsRef.current.length === 0 && !dragRef.current && effectsRef.current.length === 0) {
	ctx.fillStyle = "rgba(255,255,255,0.3)";
	ctx.font = "16px sans-serif";
	ctx.textAlign = "center";
	ctx.fillText("Click and drag to launch an asteroid", w / 2, h / 2 - 60);
	ctx.font = "13px sans-serif";
	ctx.fillText("Then hit Monte Carlo to simulate uncertainty", w / 2, h / 2 - 38);
	ctx.fillText("Aim at Earth for impact!", w / 2, h / 2 - 16);
	ctx.textAlign = "left";
	}
});

return (
	<div style={{ fontFamily: "var(--font-sans, system-ui)", padding: "0.5rem 0" }}>
	<canvas ref={canvasRef} width={700} height={700}
		onMouseDown={handleDown} onMouseMove={handleMove} onMouseUp={handleUp} onMouseLeave={handleUp}
		onTouchStart={handleDown} onTouchMove={handleMove} onTouchEnd={handleUp}
		style={{ width: "100%", borderRadius: "var(--border-radius-lg, 12px)", cursor: "crosshair", touchAction: "none",
		border: "0.5px solid var(--color-border-tertiary, #222)" }}
	/>
	<div style={{ display: "flex", gap: "8px", margin: "12px 0", flexWrap: "wrap", alignItems: "center" }}>
		<button onClick={launchMonteCarlo} disabled={!lastLaunchRef.current}
		style={{ opacity: lastLaunchRef.current ? 1 : 0.4 }}>Monte Carlo</button>
		<div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
		<label style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>Samples:</label>
		<input type="range" min="10" max="200" step="10" value={mcCount}
			onChange={e => setMcCount(+e.target.value)} style={{ width: "100px" }} />
		<span style={{ fontSize: "13px", color: "var(--color-text-secondary)", minWidth: "28px" }}>{mcCount}</span>
		</div>
		<button onClick={clearAll}>Clear all</button>
	</div>
	{(stats.total > 0 || stats.impacts > 0) && (
		<div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: "10px", marginTop: "8px" }}>
		{[
			["Active", `${stats.total}`],
			["Close", `${stats.close}`],
			["Closest", stats.closest ? `${(stats.closest / AU).toFixed(4)} AU` : "-"],
			["Impacts", `${stats.impacts}`, stats.impacts > 0 ? "var(--color-text-danger, #e24b4a)" : null],
			["Collisions", `${stats.collisions}`],
		].map(([l, v, color]) => (
			<div key={l} style={{ background: "var(--color-background-secondary)", borderRadius: "var(--border-radius-md, 8px)", padding: "0.6rem" }}>
			<p style={{ fontSize: "11px", color: "var(--color-text-secondary)", margin: 0 }}>{l}</p>
			<p style={{ fontSize: "16px", fontWeight: 500, margin: "2px 0 0", color: color || "inherit" }}>{v}</p>
			</div>
		))}
		</div>
	)}
	<p style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginTop: "12px" }}>
		Click and drag to launch. Aim at Earth for impact. Monte Carlo sprays from last launch point. Asteroids collide with each other, shatter near the Sun, and impact Earth.
	</p>
	</div>
);
}

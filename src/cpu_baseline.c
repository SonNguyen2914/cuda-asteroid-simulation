#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <time.h>
#include <string.h>
#include "../include/physics.h"

// ---------- Gravitational acceleration on body ----------
// Computes acceleration on body at (x,y,z) due to Sun at origin and Earth
static void compute_accel(double x, double y, double z,
						double ex, double ey, double ez,
						double *ax, double *ay, double *az) {
	// Acceleration due to Sun (at origin)
	double r_sun = sqrt(x*x + y*y + z*z);
	double a_sun = -G * M_SUN / (r_sun * r_sun * r_sun);
	*ax = a_sun * x;
	*ay = a_sun * y;
	*az = a_sun * z;

	// Acceleration due to Earth
	double dx = x - ex, dy = y - ey, dz = z - ez;
	double r_earth = sqrt(dx*dx + dy*dy + dz*dz);
	double a_earth = -G * M_EARTH / (r_earth * r_earth * r_earth);
	*ax += a_earth * dx;
	*ay += a_earth * dy;
	*az += a_earth * dz;
}

// ---------- RK4 step for asteroid ----------
// Earth position is propagated separately (circular orbit approximation)
static void rk4_step(State *ast, double *earth_x, double *earth_y, double *earth_z,
					double *earth_vx, double *earth_vy, double *earth_vz, double dt) {
	double ex = *earth_x, ey = *earth_y, ez = *earth_z;
	double ax, ay, az;

	// k1
	compute_accel(ast->x, ast->y, ast->z, ex, ey, ez, &ax, &ay, &az);
	double k1x = ast->vx, k1y = ast->vy, k1z = ast->vz;
	double k1vx = ax, k1vy = ay, k1vz = az;

	// k2
	double hx = ast->x + 0.5*dt*k1x, hy = ast->y + 0.5*dt*k1y, hz = ast->z + 0.5*dt*k1z;
	compute_accel(hx, hy, hz, ex, ey, ez, &ax, &ay, &az);
	double k2x = ast->vx + 0.5*dt*k1vx, k2y = ast->vy + 0.5*dt*k1vy, k2z = ast->vz + 0.5*dt*k1vz;
	double k2vx = ax, k2vy = ay, k2vz = az;

	// k3
	hx = ast->x + 0.5*dt*k2x; hy = ast->y + 0.5*dt*k2y; hz = ast->z + 0.5*dt*k2z;
	compute_accel(hx, hy, hz, ex, ey, ez, &ax, &ay, &az);
	double k3x = ast->vx + 0.5*dt*k2vx, k3y = ast->vy + 0.5*dt*k2vy, k3z = ast->vz + 0.5*dt*k2vz;
	double k3vx = ax, k3vy = ay, k3vz = az;

	// k4
	hx = ast->x + dt*k3x; hy = ast->y + dt*k3y; hz = ast->z + dt*k3z;
	compute_accel(hx, hy, hz, ex, ey, ez, &ax, &ay, &az);
	double k4x = ast->vx + dt*k3vx, k4y = ast->vy + dt*k3vy, k4z = ast->vz + dt*k3vz;
	double k4vx = ax, k4vy = ay, k4vz = az;

	// Update asteroid state
	ast->x  += dt/6.0 * (k1x  + 2*k2x  + 2*k3x  + k4x);
	ast->y  += dt/6.0 * (k1y  + 2*k2y  + 2*k3y  + k4y);
	ast->z  += dt/6.0 * (k1z  + 2*k2z  + 2*k3z  + k4z);
	ast->vx += dt/6.0 * (k1vx + 2*k2vx + 2*k3vx + k4vx);
	ast->vy += dt/6.0 * (k1vy + 2*k2vy + 2*k3vy + k4vy);
	ast->vz += dt/6.0 * (k1vz + 2*k2vz + 2*k3vz + k4vz);

	// Propagate Earth (circular orbit around Sun)
	double evx = *earth_vx, evy = *earth_vy, evz = *earth_vz;
	double r_e = sqrt(ex*ex + ey*ey + ez*ez);
	double ae = -G * M_SUN / (r_e * r_e * r_e);
	*earth_x  += dt * evx;
	*earth_y  += dt * evy;
	*earth_z  += dt * evz;
	*earth_vx += dt * ae * ex;
	*earth_vy += dt * ae * ey;
	*earth_vz += dt * ae * ez;
}

// ---------- Run one Monte Carlo simulation ----------
static SimResult run_single_sim(State ast_init) {
	State ast = ast_init;
	double ex = EARTH_X0, ey = EARTH_Y0, ez = EARTH_Z0;
	double evx = EARTH_VX0, evy = EARTH_VY0, evz = EARTH_VZ0;

	double min_dist = 1e30;

	for (int step = 0; step < N_STEPS; step++) {
		rk4_step(&ast, &ex, &ey, &ez, &evx, &evy, &evz, DT);

		double dist = vec_dist(ast.x, ast.y, ast.z, ex, ey, ez);
		if (dist < min_dist) min_dist = dist;
	}

	SimResult res;
	res.min_distance = min_dist;
	res.close_approach = (min_dist < CLOSE_APPROACH_DIST) ? 1 : 0;
	return res;
}

// ---------- Gaussian random (Box-Muller) ----------
static double randn() {
	double u1 = (double)rand() / RAND_MAX;
	double u2 = (double)rand() / RAND_MAX;
	if (u1 < 1e-15) u1 = 1e-15;
	return sqrt(-2.0 * log(u1)) * cos(2.0 * M_PI * u2);
}

// ---------- Main ----------
int main(int argc, char **argv) {
	int n_sims = 10000;
	if (argc > 1) n_sims = atoi(argv[1]);

	// Nominal asteroid initial conditions
	// Tuned to barely graze Earth's close-approach zone (0.05 AU)
	State nominal;
	nominal.x  = 0.9 * AU;
	nominal.y  = 0.0;
	nominal.z  = 0.0;
	nominal.vx = 0.0;
	nominal.vy = 33300.0;
	nominal.vz = 0.0;

	// Perturbation standard deviations
	double pos_sigma = 1e7;     // 10,000 km position uncertainty
	double vel_sigma = 200.0;   // 200 m/s velocity uncertainty

	printf("=== CPU Monte Carlo Orbit Propagation ===\n");
	printf("Simulations: %d\n", n_sims);
	printf("Timestep: %.1f days, Steps: %d (%.1f days total)\n",
		DT/DAY, N_STEPS, N_STEPS*DT/DAY);
	printf("Close approach threshold: %.4f AU\n\n", CLOSE_APPROACH_DIST / AU);

	srand(42);

	SimResult *results = (SimResult*)malloc(n_sims * sizeof(SimResult));
	double *init_states = (double*)malloc(n_sims * STATE_DIM * sizeof(double));

	// Generate perturbed initial conditions
	for (int i = 0; i < n_sims; i++) {
		init_states[i*STATE_DIM + 0] = nominal.x  + pos_sigma * randn();
		init_states[i*STATE_DIM + 1] = nominal.y  + pos_sigma * randn();
		init_states[i*STATE_DIM + 2] = nominal.z  + pos_sigma * randn();
		init_states[i*STATE_DIM + 3] = nominal.vx + vel_sigma * randn();
		init_states[i*STATE_DIM + 4] = nominal.vy + vel_sigma * randn();
		init_states[i*STATE_DIM + 5] = nominal.vz + vel_sigma * randn();
	}

	// Run simulations
	struct timespec t_start, t_end;
	clock_gettime(CLOCK_MONOTONIC, &t_start);

	for (int i = 0; i < n_sims; i++) {
		State ast;
		ast.x  = init_states[i*STATE_DIM + 0];
		ast.y  = init_states[i*STATE_DIM + 1];
		ast.z  = init_states[i*STATE_DIM + 2];
		ast.vx = init_states[i*STATE_DIM + 3];
		ast.vy = init_states[i*STATE_DIM + 4];
		ast.vz = init_states[i*STATE_DIM + 5];
		results[i] = run_single_sim(ast);
	}

	clock_gettime(CLOCK_MONOTONIC, &t_end);
	double elapsed = (t_end.tv_sec - t_start.tv_sec) +
					(t_end.tv_nsec - t_start.tv_nsec) / 1e9;

	// Analyze results
	int close_count = 0;
	double total_min_dist = 0.0;
	double global_min = 1e30;
	for (int i = 0; i < n_sims; i++) {
		close_count += results[i].close_approach;
		total_min_dist += results[i].min_distance;
		if (results[i].min_distance < global_min)
			global_min = results[i].min_distance;
	}

	printf("--- Results ---\n");
	printf("Close approaches:     %d / %d (%.4f%%)\n",
		close_count, n_sims, 100.0 * close_count / n_sims);
	printf("Mean closest dist:    %.6f AU\n", total_min_dist / n_sims / AU);
	printf("Global min dist:      %.6f AU\n", global_min / AU);
	printf("CPU time:             %.4f seconds\n", elapsed);
	printf("Throughput:           %.0f sims/sec\n", n_sims / elapsed);

	// Save results for Phase 2 training data
	if (argc > 2 && strcmp(argv[2], "--save") == 0) {
		FILE *fp = fopen("data/training_data.csv", "w");
		if (fp) {
			fprintf(fp, "x,y,z,vx,vy,vz,min_distance\n");
			for (int i = 0; i < n_sims; i++) {
				fprintf(fp, "%.6e,%.6e,%.6e,%.6e,%.6e,%.6e,%.6e\n",
						init_states[i*STATE_DIM + 0],
						init_states[i*STATE_DIM + 1],
						init_states[i*STATE_DIM + 2],
						init_states[i*STATE_DIM + 3],
						init_states[i*STATE_DIM + 4],
						init_states[i*STATE_DIM + 5],
						results[i].min_distance);
			}
			fclose(fp);
			printf("\nTraining data saved to data/training_data.csv\n");
		}
	}

	free(results);
	free(init_states);
	return 0;
}

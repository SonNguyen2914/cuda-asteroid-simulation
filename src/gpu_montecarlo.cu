#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#include <cuda_runtime.h>
#include <curand_kernel.h>
#include "../include/physics.h"

#define BLOCK_SIZE 256

#define CUDA_CHECK(call) do { \
	cudaError_t err = call; \
	if (err != cudaSuccess) { \
		fprintf(stderr, "CUDA error at %s:%d: %s\n", __FILE__, __LINE__, \
				cudaGetErrorString(err)); \
		exit(1); \
	} \
} while(0)

// ---------- Device: gravitational acceleration ----------
__device__ void d_compute_accel(double x, double y, double z,
								double ex, double ey, double ez,
								double *ax, double *ay, double *az) {
	// Sun at origin
	double r_sun = sqrt(x*x + y*y + z*z);
	double a_sun = -G * M_SUN / (r_sun * r_sun * r_sun);
	*ax = a_sun * x;
	*ay = a_sun * y;
	*az = a_sun * z;

	// Earth
	double dx = x - ex, dy = y - ey, dz = z - ez;
	double r_earth = sqrt(dx*dx + dy*dy + dz*dz);
	double a_earth = -G * M_EARTH / (r_earth * r_earth * r_earth);
	*ax += a_earth * dx;
	*ay += a_earth * dy;
	*az += a_earth * dz;
}

// ---------- Kernel: Initialize cuRAND states ----------
__global__ void init_curand(curandState *states, unsigned long seed, int n) {
	int idx = blockIdx.x * blockDim.x + threadIdx.x;
	if (idx < n) {
		curand_init(seed, idx, 0, &states[idx]);
	}
}

// ---------- Kernel: Generate perturbed initial conditions ----------
__global__ void generate_initial_conditions(curandState *rand_states,
											double *init_states,
											double nom_x, double nom_y, double nom_z,
											double nom_vx, double nom_vy, double nom_vz,
											double pos_sigma, double vel_sigma,
											int n) {
	int idx = blockIdx.x * blockDim.x + threadIdx.x;
	if (idx < n) {
		curandState local_state = rand_states[idx];
		init_states[idx * STATE_DIM + 0] = nom_x  + pos_sigma * curand_normal_double(&local_state);
		init_states[idx * STATE_DIM + 1] = nom_y  + pos_sigma * curand_normal_double(&local_state);
		init_states[idx * STATE_DIM + 2] = nom_z  + pos_sigma * curand_normal_double(&local_state);
		init_states[idx * STATE_DIM + 3] = nom_vx + vel_sigma * curand_normal_double(&local_state);
		init_states[idx * STATE_DIM + 4] = nom_vy + vel_sigma * curand_normal_double(&local_state);
		init_states[idx * STATE_DIM + 5] = nom_vz + vel_sigma * curand_normal_double(&local_state);
		rand_states[idx] = local_state;
	}
}

// ---------- Kernel: RK4 orbit propagation + close approach detection ----------
__global__ void propagate_orbits(double *init_states, double *min_distances,
								int *close_approaches, int n) {
	int idx = blockIdx.x * blockDim.x + threadIdx.x;
	if (idx >= n) return;

	// Load asteroid initial state
	double ax_ = init_states[idx * STATE_DIM + 0];
	double ay_ = init_states[idx * STATE_DIM + 1];
	double az_ = init_states[idx * STATE_DIM + 2];
	double avx = init_states[idx * STATE_DIM + 3];
	double avy = init_states[idx * STATE_DIM + 4];
	double avz = init_states[idx * STATE_DIM + 5];

	// Earth initial state
	double ex = EARTH_X0, ey = EARTH_Y0, ez = EARTH_Z0;
	double evx = EARTH_VX0, evy = EARTH_VY0, evz = EARTH_VZ0;

	double min_dist = 1e30;
	double dt = DT;

	for (int step = 0; step < N_STEPS; step++) {
		// --- RK4 for asteroid ---
		double acx, acy, acz;

		// k1
		d_compute_accel(ax_, ay_, az_, ex, ey, ez, &acx, &acy, &acz);
		double k1x = avx, k1y = avy, k1z = avz;
		double k1vx = acx, k1vy = acy, k1vz = acz;

		// k2
		double hx = ax_ + 0.5*dt*k1x, hy = ay_ + 0.5*dt*k1y, hz = az_ + 0.5*dt*k1z;
		d_compute_accel(hx, hy, hz, ex, ey, ez, &acx, &acy, &acz);
		double k2x = avx + 0.5*dt*k1vx, k2y = avy + 0.5*dt*k1vy, k2z = avz + 0.5*dt*k1vz;
		double k2vx = acx, k2vy = acy, k2vz = acz;

		// k3
		hx = ax_ + 0.5*dt*k2x; hy = ay_ + 0.5*dt*k2y; hz = az_ + 0.5*dt*k2z;
		d_compute_accel(hx, hy, hz, ex, ey, ez, &acx, &acy, &acz);
		double k3x = avx + 0.5*dt*k2vx, k3y = avy + 0.5*dt*k2vy, k3z = avz + 0.5*dt*k2vz;
		double k3vx = acx, k3vy = acy, k3vz = acz;

		// k4
		hx = ax_ + dt*k3x; hy = ay_ + dt*k3y; hz = az_ + dt*k3z;
		d_compute_accel(hx, hy, hz, ex, ey, ez, &acx, &acy, &acz);
		double k4x = avx + dt*k3vx, k4y = avy + dt*k3vy, k4z = avz + dt*k3vz;
		double k4vx = acx, k4vy = acy, k4vz = acz;

		// Update asteroid
		ax_  += dt/6.0 * (k1x  + 2*k2x  + 2*k3x  + k4x);
		ay_  += dt/6.0 * (k1y  + 2*k2y  + 2*k3y  + k4y);
		az_  += dt/6.0 * (k1z  + 2*k2z  + 2*k3z  + k4z);
		avx += dt/6.0 * (k1vx + 2*k2vx + 2*k3vx + k4vx);
		avy += dt/6.0 * (k1vy + 2*k2vy + 2*k3vy + k4vy);
		avz += dt/6.0 * (k1vz + 2*k2vz + 2*k3vz + k4vz);

		// Update Earth (simple Euler for circular orbit) - BUG FIX: use old positions
		double r_e = sqrt(ex*ex + ey*ey + ez*ez);
		double ae = -G * M_SUN / (r_e * r_e * r_e);
		double old_ex = ex, old_ey = ey, old_ez = ez;
		ex  += dt * evx;
		ey  += dt * evy;
		ez  += dt * evz;
		evx += dt * ae * old_ex;
		evy += dt * ae * old_ey;
		evz += dt * ae * old_ez;

		// Check distance
		double dx = ax_ - ex, dy = ay_ - ey, dz = az_ - ez;
		double dist = sqrt(dx*dx + dy*dy + dz*dz);
		if (dist < min_dist) min_dist = dist;
	}

	min_distances[idx] = min_dist;
	close_approaches[idx] = (min_dist < CLOSE_APPROACH_DIST) ? 1 : 0;
}

// ---------- Kernel: Parallel reduction for counting close approaches ----------
__global__ void reduce_close_approaches(int *close_approaches, int *result, int n) {
	extern __shared__ int sdata[];
	int tid = threadIdx.x;
	int idx = blockIdx.x * blockDim.x * 2 + threadIdx.x;

	sdata[tid] = 0;
	if (idx < n) sdata[tid] = close_approaches[idx];
	if (idx + blockDim.x < n) sdata[tid] += close_approaches[idx + blockDim.x];
	__syncthreads();

	for (int s = blockDim.x / 2; s > 0; s >>= 1) {
		if (tid < s) sdata[tid] += sdata[tid + s];
		__syncthreads();
	}

	if (tid == 0) atomicAdd(result, sdata[0]);
}

// ---------- Main ----------
int main(int argc, char **argv) {
	int n_sims = 100000;
	if (argc > 1) n_sims = atoi(argv[1]);
	int save_data = (argc > 2 && strcmp(argv[2], "--save") == 0);

	// Nominal asteroid - tuned to barely graze Earth's close-approach zone
	double nom_x = 0.9 * AU, nom_y = 0.0, nom_z = 0.0;
	double nom_vx = 0.0, nom_vy = 33300.0, nom_vz = 0.0;
	double pos_sigma = 1e7;   // 10,000 km
	double vel_sigma = 200.0; // 100 m/s

	printf("=== GPU Monte Carlo Orbit Propagation ===\n");
	printf("Simulations: %d\n", n_sims);
	printf("Timestep: %.1f days, Steps: %d (%.1f days total)\n",
		DT/DAY, N_STEPS, N_STEPS*DT/DAY);
	printf("Close approach threshold: %.4f AU\n\n", CLOSE_APPROACH_DIST / AU);

	int grid_size = (n_sims + BLOCK_SIZE - 1) / BLOCK_SIZE;

	// Allocate device memory
	curandState *d_rand_states;
	double *d_init_states, *d_min_distances;
	int *d_close_approaches, *d_close_count;

	CUDA_CHECK(cudaMalloc(&d_rand_states, n_sims * sizeof(curandState)));
	CUDA_CHECK(cudaMalloc(&d_init_states, n_sims * STATE_DIM * sizeof(double)));
	CUDA_CHECK(cudaMalloc(&d_min_distances, n_sims * sizeof(double)));
	CUDA_CHECK(cudaMalloc(&d_close_approaches, n_sims * sizeof(int)));
	CUDA_CHECK(cudaMalloc(&d_close_count, sizeof(int)));
	CUDA_CHECK(cudaMemset(d_close_count, 0, sizeof(int)));

	// Create CUDA events for timing
	cudaEvent_t start, stop;
	cudaEventCreate(&start);
	cudaEventCreate(&stop);

	// --- Phase 1a: Init cuRAND ---
	cudaEventRecord(start);
	init_curand<<<grid_size, BLOCK_SIZE>>>(d_rand_states, 42UL, n_sims);
	cudaEventRecord(stop);
	cudaEventSynchronize(stop);
	float ms_curand;
	cudaEventElapsedTime(&ms_curand, start, stop);
	printf("cuRAND init:          %.4f ms\n", ms_curand);

	// --- Phase 1b: Generate initial conditions ---
	cudaEventRecord(start);
	generate_initial_conditions<<<grid_size, BLOCK_SIZE>>>(
		d_rand_states, d_init_states,
		nom_x, nom_y, nom_z, nom_vx, nom_vy, nom_vz,
		pos_sigma, vel_sigma, n_sims);
	cudaEventRecord(stop);
	cudaEventSynchronize(stop);
	float ms_init;
	cudaEventElapsedTime(&ms_init, start, stop);
	printf("Init conditions gen:  %.4f ms\n", ms_init);

	// --- Phase 1c: Propagate orbits ---
	cudaEventRecord(start);
	propagate_orbits<<<grid_size, BLOCK_SIZE>>>(
		d_init_states, d_min_distances, d_close_approaches, n_sims);
	cudaEventRecord(stop);
	cudaEventSynchronize(stop);
	float ms_prop;
	cudaEventElapsedTime(&ms_prop, start, stop);
	printf("Orbit propagation:    %.4f ms\n", ms_prop);

	// --- Phase 1d: Reduce close approaches ---
	int reduce_grid = (n_sims + BLOCK_SIZE * 2 - 1) / (BLOCK_SIZE * 2);
	cudaEventRecord(start);
	reduce_close_approaches<<<reduce_grid, BLOCK_SIZE, BLOCK_SIZE * sizeof(int)>>>(
		d_close_approaches, d_close_count, n_sims);
	cudaEventRecord(stop);
	cudaEventSynchronize(stop);
	float ms_reduce;
	cudaEventElapsedTime(&ms_reduce, start, stop);
	printf("Reduction:            %.4f ms\n", ms_reduce);

	float ms_total = ms_curand + ms_init + ms_prop + ms_reduce;
	printf("Total GPU time:       %.4f ms\n\n", ms_total);

	// Copy results back
	int close_count;
	CUDA_CHECK(cudaMemcpy(&close_count, d_close_count, sizeof(int), cudaMemcpyDeviceToHost));

	double *h_min_distances = (double*)malloc(n_sims * sizeof(double));
	CUDA_CHECK(cudaMemcpy(h_min_distances, d_min_distances, n_sims * sizeof(double), cudaMemcpyDeviceToHost));

	// Analyze
	double total_min = 0.0, global_min = 1e30;
	for (int i = 0; i < n_sims; i++) {
		total_min += h_min_distances[i];
		if (h_min_distances[i] < global_min) global_min = h_min_distances[i];
	}

	printf("--- Results ---\n");
	printf("Close approaches:     %d / %d (%.4f%%)\n",
		close_count, n_sims, 100.0 * close_count / n_sims);
	printf("Mean closest dist:    %.6f AU\n", total_min / n_sims / AU);
	printf("Global min dist:      %.6f AU\n", global_min / AU);
	printf("Throughput:           %.0f sims/sec\n", n_sims / (ms_total / 1000.0));

	// Save training data for Phase 2
	if (save_data) {
		double *h_init_states = (double*)malloc(n_sims * STATE_DIM * sizeof(double));
		CUDA_CHECK(cudaMemcpy(h_init_states, d_init_states, n_sims * STATE_DIM * sizeof(double), cudaMemcpyDeviceToHost));

		FILE *fp = fopen("data/training_data.csv", "w");
		if (fp) {
			fprintf(fp, "x,y,z,vx,vy,vz,min_distance\n");
			for (int i = 0; i < n_sims; i++) {
				fprintf(fp, "%.6e,%.6e,%.6e,%.6e,%.6e,%.6e,%.6e\n",
						h_init_states[i*STATE_DIM + 0],
						h_init_states[i*STATE_DIM + 1],
						h_init_states[i*STATE_DIM + 2],
						h_init_states[i*STATE_DIM + 3],
						h_init_states[i*STATE_DIM + 4],
						h_init_states[i*STATE_DIM + 5],
						h_min_distances[i]);
			}
			fclose(fp);
			printf("\nTraining data saved to data/training_data.csv\n");
		}
		free(h_init_states);
	}

	// Cleanup
	free(h_min_distances);
	cudaFree(d_rand_states);
	cudaFree(d_init_states);
	cudaFree(d_min_distances);
	cudaFree(d_close_approaches);
	cudaFree(d_close_count);
	cudaEventDestroy(start);
	cudaEventDestroy(stop);

	return 0;
}

#ifndef PHYSICS_H
#define PHYSICS_H

#include <math.h>

//Physical Constants (SI units)
#define G			6.67430e-11			// gravitational constant (m^3 kg^-1 s^-2)
#define M_SUN		1.98892e30			// mass of the Sun (kg)
#define M_EARTH		5.97219e24			// mass of Earth (kg)
#define AU			1.496e11			// 1 astronomical unit (m)
#define DAY			86400.0				// seconds in a day

//Simulation Parameters
#define DT			(0.5 * DAY)			// timestep: 0.5 day in seconds
#define N_STEPS		730					// number of timesteps (~1 year at 0.5 day/step)
#define STATE_DIM	6					// state vector: x,y,z, vx,vy,vz

//Earth's orbital parameters (circular approximation)
//Earth at (1 AU, 0, 0) with circular velocity in +y direction
#define EARTH_X0	AU
#define EARTH_Y0	0.0
#define EARTH_Z0	0.0
#define EARTH_VX0	0.0
#define EARTH_VY0	29784.0				// ~29.784 km/s orbital velocity
#define EARTH_VZ0	0.0

//Close approach threshold
//NOTE: This is a close-approach threshold, not a collision/impact radius.
//0.05 AU ~ 7.48 million km >> Earth's radius (6,371 km)
#define CLOSE_APPROACH_DIST	(0.05 * AU)	// 0.05 AU ~ 7.48 million km

//Data Structures
typedef struct {
	double x, y, z;
	double vx, vy, vz;
} State;

typedef struct {
	double	min_distance;				//closest approach to Earth (m)
	int		close_approach;				//1 if within threshold, 0 otherwise
} SimResult;

//Utility
static inline double vec_dist(double x1, double y1, double z1,
							double x2, double y2, double z2) {
	double dx = x1 - x2, dy = y1 - y2, dz = z1 - z2;
	return sqrt(dx*dx + dy*dy + dz*dz);
}

#endif //PHYSICS_H

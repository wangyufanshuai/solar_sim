/*
 * Independent X1 reference. Integrate Cartesian Newtonian acceleration via
 * adaptive Taylor series in physical time at IEEE binary128 precision.
 * GCC on x86: g++ -O3 -std=c++20 scripts/validate-x1-reference.cpp -o reference
 */
#include <algorithm>
#include <array>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

static_assert(__FLT128_MANT_DIG__ == 113);
using Real = __float128;
constexpr int degree = 28;
using Vector = std::array<Real, 2>;
using Masses = std::array<Real, 3>;
using Vectors = std::array<Vector, 3>;
using Polynomial = std::array<Real, degree + 1>;
using Jets = std::array<std::array<Polynomial, 2>, 3>;
constexpr std::array<std::array<int, 2>, 3> pairs{{{0, 1}, {0, 2}, {1, 2}}};

struct State {
  Vectors position;
  Vectors velocity;
};
struct Pericenter {
  Real time = 0;
  Real distance = 1000000;
};

Real absq(Real x) { return x < 0 ? -x : x; }

Real square_root(Real x) {
  if (x == 0) return 0;
  Real y = std::sqrt(static_cast<long double>(x));
  for (int i = 0; i < 2; ++i) y = (y + x / y) / 2;
  return y;
}

Vector difference(Vector a, Vector b) { return {a[0] - b[0], a[1] - b[1]}; }
Real dot(Vector a, Vector b) { return a[0] * b[0] + a[1] * b[1]; }

Real energy(const State& state, const Masses& masses) {
  Real result = 0;
  for (int i = 0; i < 3; ++i) result += masses[i] * dot(state.velocity[i], state.velocity[i]) / 2;
  for (auto [i, j] : pairs) {
    const auto delta = difference(state.position[j], state.position[i]);
    result -= masses[i] * masses[j] / square_root(dot(delta, delta));
  }
  return result;
}

Jets expansion(const State& state, const Masses& masses) {
  Jets coordinates{};
  for (int body = 0; body < 3; ++body) {
    for (int axis = 0; axis < 2; ++axis) {
      coordinates[body][axis][0] = state.position[body][axis];
      coordinates[body][axis][1] = state.velocity[body][axis];
    }
  }
  std::array<std::array<Polynomial, 2>, 3> pairOffsets{};
  std::array<Polynomial, 3> squaredDistances{}, inverseCubes{};
  for (int n = 0; n <= degree - 2; ++n) {
    Vectors accelerations{};
    for (int pair = 0; pair < 3; ++pair) {
      const auto [i, j] = pairs[pair];
      auto& offset = pairOffsets[pair];
      auto& distance = squaredDistances[pair];
      auto& inverse = inverseCubes[pair];
      for (int axis = 0; axis < 2; ++axis) {
        offset[axis][n] = coordinates[j][axis][n] - coordinates[i][axis][n];
        for (int k = 0; k <= n; ++k) distance[n] += offset[axis][k] * offset[axis][n - k];
      }
      if (n == 0) {
        if (distance[0] == 0) throw std::runtime_error("Cartesian reference encountered a collision");
        inverse[0] = 1 / (distance[0] * square_root(distance[0]));
      } else {
        // If w = d^(-3/2), then d w' = -3 d' w / 2. Match Taylor coefficients.
        Real numerator = 0;
        for (int k = 1; k <= n; ++k) numerator -= (2 * n + k) * distance[k] * inverse[n - k];
        inverse[n] = numerator / (2 * n * distance[0]);
      }
      for (int axis = 0; axis < 2; ++axis) {
        Real force = 0;
        for (int k = 0; k <= n; ++k) force += offset[axis][k] * inverse[n - k];
        accelerations[i][axis] += masses[j] * force;
        accelerations[j][axis] -= masses[i] * force;
      }
    }
    for (int body = 0; body < 3; ++body) {
      for (int axis = 0; axis < 2; ++axis) coordinates[body][axis][n + 2] = accelerations[body][axis] / ((n + 1) * (n + 2));
    }
  }
  return coordinates;
}

State evaluate(const Jets& coefficients, Real step) {
  State state{};
  for (int body = 0; body < 3; ++body) {
    for (int axis = 0; axis < 2; ++axis) {
      const auto& series = coefficients[body][axis];
      Real position = series[degree], velocity = degree * position;
      for (int k = degree - 1; k > 0; --k) {
        position = position * step + series[k];
        velocity = velocity * step + k * series[k];
      }
      state.position[body][axis] = position * step + series[0];
      state.velocity[body][axis] = velocity;
    }
  }
  return state;
}

Real choose_step(const Jets& coefficients, long double tolerance, Real remaining) {
  long double step = 0.10L;
  for (const auto& body : coefficients) {
    for (const auto& axis : body) {
      for (int n : {degree - 1, degree}) {
        const auto value = static_cast<long double>(absq(axis[n]));
        if (value > 0) step = std::min(step, 0.8L * std::pow(tolerance / value, 1.0L / n));
      }
    }
  }
  return std::min(static_cast<Real>(step), remaining);
}

Real radial(const State& state, int i, int j) {
  return dot(difference(state.position[j], state.position[i]), difference(state.velocity[j], state.velocity[i]));
}

void print_vector(Vector xy) {
  std::cout << '[' << static_cast<double>(xy[0]) << ',' << static_cast<double>(xy[1]) << ",0]";
}

void print_sample(Real time, const State& state) {
  std::cout << "{\"time\":" << static_cast<double>(time) << ",\"positions\":[";
  for (int body = 0; body < 3; ++body) {
    if (body > 0) std::cout << ',';
    print_vector(state.position[body]);
  }
  std::cout << "],\"velocities\":[";
  for (int body = 0; body < 3; ++body) {
    if (body > 0) std::cout << ',';
    print_vector(state.velocity[body]);
  }
  std::cout << "]}";
}

int main(int argc, char** argv) {
  const std::string name = argc > 1 ? argv[1] : "";
  if ((name != "burrau" && name != "figure-eight") || argc != 3) {
    throw std::runtime_error("Use reference burrau|figure-eight tolerance");
  }
  const long double tolerance = std::stold(argv[2]);
  if (!std::isfinite(tolerance) || tolerance <= 0 || tolerance >= 1) throw std::runtime_error("Invalid tolerance");
  const bool burrau = name == "burrau";
  const Masses masses = burrau ? Masses{3, 4, 5} : Masses{1, 1, 1};
  State state{};
  std::vector<Real> targets{0};
  if (burrau) {
    state.position = {{{1, 3}, {-2, -1}, {1, -1}}};
    for (int t : {5, 10, 15, 20, 30, 40, 50, 60, 70, 80}) targets.push_back(t);
  } else {
    const Real x = Real{97000436} / 100000000, y = -Real{24308753} / 100000000;
    const Vector v{Real{93240737} / 200000000, Real{86473146} / 200000000};
    state = {{{{x, y}, {-x, -y}, {0, 0}}}, {{v, v, {-2 * v[0], -2 * v[1]}}}};
    const Real period = Real{632591398} / 100000000;
    for (int cycle = 1; cycle <= 100; ++cycle) targets.push_back(cycle * period);
  }
  const Real initial = energy(state, masses);
  Real time = 0, max_energy_error = 0;
  int steps = 0;
  std::array<Pericenter, 3> pericenters{};
  std::cout << std::setprecision(std::numeric_limits<double>::max_digits10)
            << "{\"case\":\"" << name << "\",\"precisionBits\":113,\"degree\":" << degree
            << ",\"tailTolerance\":" << static_cast<double>(tolerance) << ",\"checkpoints\":[";
  for (const Real target : targets) {
    while (time < target) {
      const Jets coefficients = expansion(state, masses);
      const Real step = choose_step(coefficients, tolerance, target - time);
      if (time + step <= time || ++steps > 1000000) throw std::runtime_error("Cartesian time resolution exhausted");
      const State next = evaluate(coefficients, step);
      if (burrau) {
        for (int pair = 0; pair < 3; ++pair) {
          const auto [i, j] = pairs[pair];
          if (radial(state, i, j) >= 0 || radial(next, i, j) <= 0) continue;
          Real lo = 0, hi = step;
          for (int k = 0; k < 94; ++k) {
            const Real middle = (lo + hi) / 2;
            if (radial(evaluate(coefficients, middle), i, j) < 0) lo = middle;
            else hi = middle;
          }
          const Real root = (lo + hi) / 2;
          const auto at_root = evaluate(coefficients, root);
          const auto d = difference(at_root.position[j], at_root.position[i]);
          const Real separation = square_root(dot(d, d));
          if (separation < pericenters[pair].distance) pericenters[pair] = {time + root, separation};
        }
      }
      time += step;
      state = next;
      max_energy_error = std::max(max_energy_error, absq((energy(state, masses) - initial) / initial));
    }
    if (target > 0) std::cout << ',';
    print_sample(target, state);
  }
  std::cout << "],\"steps\":" << steps << ",\"maxRelativeEnergyError\":" << static_cast<double>(max_energy_error);
  if (burrau) {
    std::cout << ",\"pericenters\":[";
    for (int pair = 0; pair < 3; ++pair) {
      if (pair > 0) std::cout << ',';
      const auto [i, j] = pairs[pair];
      std::cout << "{\"pair\":[" << i << ',' << j << "],\"time\":" << static_cast<double>(pericenters[pair].time)
                << ",\"distance\":" << static_cast<double>(pericenters[pair].distance) << '}';
    }
    std::cout << ']';
  }
  std::cout << "}\n";
}

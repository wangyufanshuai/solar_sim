export type Vector3 = readonly [number, number, number];

export interface NewtonianBody {
  readonly mass: number;
  readonly position: Vector3;
  readonly velocity: Vector3;
}

export interface NewtonianSnapshot {
  readonly time: number;
  readonly bodies: readonly NewtonianBody[];
}

export interface ChainOptions {
  readonly gravitationalConstant: number;
  readonly relativeTolerance?: number;
  /** Higher starting order can be cheaper for long, nearly periodic trajectories. */
  readonly minimumOrder?: 6 | 8 | 10 | 12 | 14;
}

type MutableVector3 = [number, number, number];

interface Pair {
  readonly i: number;
  readonly j: number;
  readonly massProduct: number;
  readonly muI: number;
  readonly muJ: number;
}

const SUBSTEPS = [2, 4, 6, 8, 12, 16, 24, 32] as const;

function difference(values: Float64Array, first: number, second: number, offset = 0): MutableVector3 {
  const valuesOut: MutableVector3 = [0, 0, 0];
  const start = 3 * Math.min(first, second) + offset;
  const end = 3 * Math.max(first, second) + offset;
  for (let k = start; k < end; k += 3) {
    valuesOut[0] += values[k]!;
    valuesOut[1] += values[k + 1]!;
    valuesOut[2] += values[k + 2]!;
  }
  return first <= second ? valuesOut : [-valuesOut[0], -valuesOut[1], -valuesOut[2]];
}

function distanceSquared(vector: Vector3): number {
  return vector[0] ** 2 + vector[1] ** 2 + vector[2] ** 2;
}

function shortestChain(count: number, getDistance: (i: number, j: number) => number): number[] {
  let first = 0, second = 1, minimum = getDistance(first, second);
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const distance = getDistance(i, j);
      if (distance < minimum) {
        minimum = distance;
        first = i;
        second = j;
      }
    }
  }
  const order = [first, second];
  while (order.length < count) {
    let add = -1, atStart = false;
    minimum = Infinity;
    for (let i = 0; i < count; i++) {
      if (order.includes(i)) continue;
      const head = getDistance(order[0]!, i);
      const tail = getDistance(order.at(-1)!, i);
      if (Math.min(head, tail) < minimum) {
        add = i;
        atStart = head <= tail;
        minimum = Math.min(head, tail);
      }
    }
    if (atStart) order.unshift(add);
    else order.push(add);
  }
  return order;
}

function subtract(a: Vector3, b: Vector3): MutableVector3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function massCenter(bodies: readonly NewtonianBody[], key: "position" | "velocity", total: number): MutableVector3 {
  const mean: MutableVector3 = [0, 0, 0];
  for (const body of bodies) {
    for (let k = 0; k < 3; k++) mean[k] += body.mass * body[key][k]! / total;
  }
  return mean;
}

/**
 * Newtonian logarithmic-Hamiltonian integration in chain coordinates.
 * A symmetric drift–kick–drift step uses dt/ds proportional to 1/(T+B) and
 * velocity kicks proportional to 1/U. Even-power extrapolation controls the
 * error, including the elapsed physical time. No length softening is applied.
 */
export class RegularizedChain {
  private readonly masses: number[];
  private readonly massTotal: number;
  private readonly gravity: number;
  private readonly tolerance: number;
  private readonly minimumLevel: number;
  private readonly centerPosition: Vector3;
  private readonly centerVelocity: Vector3;
  private readonly width: number;
  private readonly binding: number;
  private readonly timeScale: number;
  private readonly positionFloor: number;
  private readonly velocityFloor: number;
  private readonly timeFloor: number;
  private order: number[];
  private pairs: Pair[];
  private state: Float64Array;
  private elapsed = 0;
  private trialSize: number;
  private accepted = 0;
  private rejected = 0;
  private chainChanges = 0;

  constructor(bodies: readonly NewtonianBody[], {gravitationalConstant, relativeTolerance = 1e-13, minimumOrder = 6}: ChainOptions) {
    if (bodies.length < 2 || bodies.length > 5) throw new RangeError("A regularized chain requires 2–5 bodies");
    if (!(gravitationalConstant > 0) || !Number.isFinite(gravitationalConstant) ||
        !Number.isFinite(relativeTolerance) || relativeTolerance < 8 * Number.EPSILON || relativeTolerance >= 1) {
      throw new RangeError("Invalid Newtonian gravity or integration tolerance");
    }
    for (const body of bodies) {
      if (!(body.mass > 0) || !Number.isFinite(body.mass) || body.position.length !== 3 || body.velocity.length !== 3 ||
          ![...body.position, ...body.velocity].every(Number.isFinite)) throw new RangeError("Invalid Newtonian body state");
    }
    this.gravity = gravitationalConstant;
    if (![6,8,10,12,14].includes(minimumOrder)) throw new RangeError("Invalid minimum order");
    this.tolerance = relativeTolerance;
    this.minimumLevel = minimumOrder / 2 - 1;
    this.masses = bodies.map(body => body.mass);
    this.massTotal = this.masses.reduce((sum, mass) => sum + mass, 0);
    this.centerPosition = massCenter(bodies, "position", this.massTotal);
    this.centerVelocity = massCenter(bodies, "velocity", this.massTotal);
    const getDistance = (i: number, j: number) => distanceSquared(subtract(bodies[i]!.position, bodies[j]!.position));
    let minDistanceSquared = Infinity;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const distance = getDistance(i, j);
        if (!(distance > 0) || !Number.isFinite(distance)) throw new RangeError("Initial chain must have finite nonzero separations");
        minDistanceSquared = Math.min(minDistanceSquared, distance);
      }
    }
    this.order = shortestChain(bodies.length, getDistance);
    this.pairs = this.makePairs();
    this.width = 3 * (bodies.length - 1);
    this.state = new Float64Array(2 * this.width + 1);
    for (let i = 0; i < bodies.length - 1; i++) {
      const a = bodies[this.order[i]!]!, b = bodies[this.order[i + 1]!]!;
      this.state.set(subtract(b.position, a.position), 3 * i);
      this.state.set(subtract(b.velocity, a.velocity), this.width + 3 * i);
    }
    const closest = Math.sqrt(minDistanceSquared);
    const dynamicalTime = Math.sqrt(closest ** 3 / (this.gravity * this.massTotal));
    const potential = this.potential(this.state);
    this.binding = potential - this.kinetic(this.state);
    this.timeScale = potential;
    this.positionFloor = closest * 0.02;
    this.velocityFloor = this.positionFloor / dynamicalTime;
    this.timeFloor = dynamicalTime * 0.02;
    this.trialSize = dynamicalTime / 4;
    if (!Number.isFinite(this.binding) || !Number.isFinite(this.timeScale) ||
        !(dynamicalTime > 0) || !Number.isFinite(dynamicalTime)) throw new RangeError("Chain scale is outside the numeric range");
  }

  get statistics() {
    return {acceptedSteps: this.accepted, rejectedSteps: this.rejected, chainChanges: this.chainChanges};
  }

  /** Internal kinetic energy and Newtonian potential in the barycentric frame. */
  energy(): number {
    return this.kinetic(this.state) - this.potential(this.state);
  }

  snapshot(): NewtonianSnapshot {
    const reconstruct = (offset: number, origin: Vector3): MutableVector3[] => {
      const values = this.order.map((_body, i) => difference(this.state, 0, i, offset));
      const mean: MutableVector3 = [0, 0, 0];
      for (let i = 0; i < values.length; i++) {
        const weight = this.masses[this.order[i]!]! / this.massTotal;
        for (let k = 0; k < 3; k++) mean[k] += weight * values[i]![k]!;
      }
      const mapped: MutableVector3[] = [];
      for (let i = 0; i < values.length; i++) {
        const value = values[i]!;
        mapped[this.order[i]!] = [
          origin[0] + (value[0] - mean[0]),
          origin[1] + (value[1] - mean[1]),
          origin[2] + (value[2] - mean[2]),
        ];
      }
      return mapped;
    };
    const center: Vector3 = [
      this.centerPosition[0] + this.elapsed * this.centerVelocity[0],
      this.centerPosition[1] + this.elapsed * this.centerVelocity[1],
      this.centerPosition[2] + this.elapsed * this.centerVelocity[2],
    ];
    const position = reconstruct(0, center);
    const velocity = reconstruct(this.width, this.centerVelocity);
    return {time: this.elapsed, bodies: this.masses.map((mass, index) => ({mass, position: position[index]!, velocity: velocity[index]!}))};
  }

  advanceTo(time: number, onStep?: (snapshot: NewtonianSnapshot, energy: number) => void): NewtonianSnapshot {
    if (!Number.isFinite(time) || time < this.elapsed) throw new RangeError("Chain target time must be finite and nondecreasing");
    const timeResolution = 4 * Number.EPSILON * time;
    let rejections = 0;
    while (this.elapsed < time) {
      const remaining = time - this.elapsed;
      if (remaining <= timeResolution) {
        this.elapsed = time;
        break;
      }
      const rate = this.timeScale / (this.kinetic(this.state) + this.binding);
      const step = Math.min(this.trialSize, 1.05 * remaining / rate);
      if (!(step > 0) || !Number.isFinite(step) || rejections >= 80) throw new Error("Chain integration could not resolve a time step");
      const trial = this.extrapolate(step);
      if (!trial) {
        this.trialSize = step * 0.5;
        this.rejected++;
        rejections++;
        continue;
      }
      const dt = trial.values[2 * this.width]!;
      if (dt > remaining + timeResolution) {
        this.trialSize = step * (remaining / dt) * 0.995;
        this.rejected++;
        rejections++;
        continue;
      }
      const next = this.elapsed + dt;
      if (next <= this.elapsed) throw new Error("Chain physical time resolution exhausted");
      this.elapsed = Math.abs(next - time) <= timeResolution ? time : next;
      trial.values[2 * this.width] = 0;
      this.state = trial.values;
      this.accepted++;
      rejections = 0;
      this.trialSize = step * Math.min(1.65, Math.max(0.5, 0.88 * Math.max(trial.error, 1e-10) ** (-1 / trial.order)));
      this.updateChain();
      onStep?.(this.snapshot(), this.energy());
    }
    return this.snapshot();
  }

  private makePairs(): Pair[] {
    const pairs: Pair[] = [];
    for (let i = 0; i < this.order.length; i++) {
      for (let j = i + 1; j < this.order.length; j++) {
        const mi = this.masses[this.order[i]!]!, mj = this.masses[this.order[j]!]!;
        pairs.push({i, j, massProduct: mi * mj, muI: this.gravity * mi, muJ: this.gravity * mj});
      }
    }
    return pairs;
  }

  private updateChain(): void {
    const getDistance = (i: number, j: number) => distanceSquared(difference(this.state, i, j));
    const indices = shortestChain(this.order.length, getDistance);
    let newLength = 0, oldLength = 0;
    for (let i = 0; i < indices.length - 1; i++) {
      newLength += Math.sqrt(getDistance(indices[i]!, indices[i + 1]!));
      oldLength += Math.sqrt(getDistance(i, i + 1));
    }
    if (newLength >= oldLength * (1 - 8 * Number.EPSILON)) return;
    const state = new Float64Array(this.state.length);
    for (let i = 0; i < indices.length - 1; i++) {
      const a = indices[i]!, b = indices[i + 1]!;
      state.set(difference(this.state, a, b), i * 3);
      state.set(difference(this.state, a, b, this.width), this.width + i * 3);
    }
    this.order = indices.map(i => this.order[i]!);
    this.state = state;
    this.pairs = this.makePairs();
    this.chainChanges++;
  }

  private kinetic(values: Float64Array): number {
    let sum = 0;
    for (const {i, j, massProduct} of this.pairs) sum += massProduct * distanceSquared(difference(values, i, j, this.width));
    return sum / (2 * this.massTotal);
  }

  private potential(values: Float64Array): number {
    let sum = 0;
    for (const {i, j, massProduct} of this.pairs) sum += massProduct / Math.sqrt(distanceSquared(difference(values, i, j)));
    return this.gravity * sum;
  }

  private leapfrog(step: number, count: number): Float64Array | undefined {
    const values = this.state.slice();
    const changes = new Float64Array(values.length);
    const accelerations = new Float64Array(this.order.length * 3);
    // Extrapolate the small changes so the initial state is not repeatedly rounded.
    const update = (index: number, increment: number) => {
      changes[index] += increment;
      values[index] = this.state[index]! + changes[index]!;
    };
    const delta = this.timeScale * step / count;
    const drift = (fraction: number) => {
      const dt = fraction * delta / (this.kinetic(values) + this.binding);
      if (!(dt > 0) || !Number.isFinite(dt)) return false;
      for (let k = 0; k < this.width; k++) update(k, dt * values[this.width + k]!);
      update(2 * this.width, dt);
      return true;
    };
    if (!drift(0.5)) return;
    for (let substep = 0; substep < count; substep++) {
      accelerations.fill(0);
      let potential = 0;
      for (const {i, j, massProduct, muI, muJ} of this.pairs) {
        const vector = difference(values, i, j);
        const radiusSquared = distanceSquared(vector);
        if (!(radiusSquared > 0) || !Number.isFinite(radiusSquared)) return;
        const inverseRadius = 1 / Math.sqrt(radiusSquared);
        const inverseCube = inverseRadius / radiusSquared;
        potential += massProduct * inverseRadius;
        for (let k = 0; k < 3; k++) {
          const direction = vector[k]! * inverseCube;
          accelerations[3 * i + k] += muJ * direction;
          accelerations[3 * j + k] -= muI * direction;
        }
      }
      const dt = delta / (this.gravity * potential);
      for (let k = 0; k < this.width; k++) {
        update(this.width + k, dt * (accelerations[k + 3]! - accelerations[k]!));
      }
      if (!drift(substep === count - 1 ? 0.5 : 1)) return;
    }
    return values.every(Number.isFinite) ? changes : undefined;
  }

  private extrapolate(step: number) {
    let previous: Float64Array[] = [];
    for (let level = 0; level < SUBSTEPS.length; level++) {
      const substeps = SUBSTEPS[level]!;
      const base = this.leapfrog(step, substeps);
      if (!base) return;
      const row = [base];
      for (let order = 1; order <= level; order++) {
        const current = row[order - 1]!, older = previous[order - 1]!;
        const divisor = (substeps / SUBSTEPS[level - order]!) ** 2 - 1;
        row.push(current.map((value, i) => value + (value - older[i]!) / divisor));
      }
      const result = row[level]!;
      if (level >= this.minimumLevel && result.at(-1)! > 0) {
        const lessAccurate = row[level - 1]!;
        let error = 0;
        for (let i = 0; i < result.length; i++) {
          const floor = i < this.width ? this.positionFloor : i < 2 * this.width ? this.velocityFloor : this.timeFloor;
          const start = this.state[i]!;
          const scale = Math.max(Math.abs(start + result[i]!), Math.abs(start), floor);
          error = Math.max(error, Math.abs(result[i]! - lessAccurate[i]!) / (this.tolerance * scale));
        }
        if (error <= 1) {
          return {values: result.map((change, i) => this.state[i]! + change), error, order: 2 * level + 1};
        }
      }
      previous = row;
    }
  }
}

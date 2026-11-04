import { describe, expect, it } from "vitest";
import { peaksFrom } from "./CallPlayer";

describe("peaksFrom", () => {
  it("scales each slice's loudest sample to 4-22px, loudest slice at the top", () => {
    const samples = new Float32Array([0, 0, 0.25, -0.5, 1, -1, 0, 0.1]);
    expect(peaksFrom(samples, 4)).toEqual([4, 13, 22, 6]);
  });

  it("keeps silence flat instead of dividing by zero", () => {
    expect(peaksFrom(new Float32Array(8), 4)).toEqual([4, 4, 4, 4]);
  });
});

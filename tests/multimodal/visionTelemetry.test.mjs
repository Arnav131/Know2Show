import assert from "node:assert/strict";
import test from "node:test";
import {
  getBodyMovement,
  getCameraFacingEstimate,
  getExpressionActivity,
  getHeadPoseEstimate,
  getPostureAlignment,
} from "../../src/lib/multimodal/visionTelemetry.mjs";

function createFaceLandmarks() {
  const landmarks = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  landmarks[33] = { x: 0.3, y: 0.4 };
  landmarks[133] = { x: 0.4, y: 0.4 };
  landmarks[468] = { x: 0.35, y: 0.4 };
  landmarks[362] = { x: 0.6, y: 0.4 };
  landmarks[263] = { x: 0.7, y: 0.4 };
  landmarks[473] = { x: 0.65, y: 0.4 };
  landmarks[1] = { x: 0.5, y: 0.55 };
  return landmarks;
}

test("estimates camera-oriented gaze from centered iris landmarks", () => {
  const landmarks = createFaceLandmarks();

  assert.equal(getCameraFacingEstimate(landmarks), true);
  landmarks[468] = { x: 0.38, y: 0.4 };
  assert.equal(getCameraFacingEstimate(landmarks), false);
  assert.equal(getCameraFacingEstimate(landmarks.slice(0, 100)), null);
});

test("estimates head yaw and roll from face landmarks", () => {
  const landmarks = createFaceLandmarks();

  assert.deepEqual(getHeadPoseEstimate(landmarks), {
    yawDegrees: 0,
    rollDegrees: 0,
  });
  landmarks[1] = { x: 0.54, y: 0.55 };
  landmarks[263] = { x: 0.7, y: 0.44 };
  assert.deepEqual(getHeadPoseEstimate(landmarks), {
    yawDegrees: 28,
    rollDegrees: 4,
  });
});

test("measures posture alignment and movement only from visible body landmarks", () => {
  const previous = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    visibility: 1,
  }));
  previous[11] = { x: 0.4, y: 0.4, visibility: 1 };
  previous[12] = { x: 0.6, y: 0.4, visibility: 1 };
  previous[23] = { x: 0.4, y: 0.7, visibility: 1 };
  previous[24] = { x: 0.6, y: 0.7, visibility: 1 };

  assert.equal(getPostureAlignment(previous), 100);
  const current = previous.map((point) => ({ ...point, x: point.x + 0.01 }));
  assert.equal(getBodyMovement(previous, current), 10);
  current[11] = { ...current[11], y: 0.5 };
  assert.equal(getPostureAlignment(current), 85);
  current[11] = { ...current[11], visibility: 0.1 };
  assert.equal(getPostureAlignment(current), null);
});

test("summarizes selected facial-action activity without inferring emotion", () => {
  assert.equal(
    getExpressionActivity({
      categories: [
        { categoryName: "mouthSmileLeft", score: 0.6 },
        { categoryName: "jawOpen", score: 0.4 },
        { categoryName: "neutral", score: 1 },
      ],
    }),
    50
  );
  assert.equal(getExpressionActivity(null), null);
});

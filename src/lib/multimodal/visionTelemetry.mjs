export function average(values) {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

export function getCameraFacingEstimate(landmarks) {
  if (landmarks.length < 478) return null;

  const irisCenters = [468, 473];
  const eyeCorners = [
    [33, 133],
    [362, 263],
  ];

  return irisCenters.every((irisIndex, eyeIndex) => {
    const iris = landmarks[irisIndex];
    const firstCorner = landmarks[eyeCorners[eyeIndex][0]];
    const secondCorner = landmarks[eyeCorners[eyeIndex][1]];
    if (!iris || !firstCorner || !secondCorner) return false;

    const eyeWidth = Math.abs(secondCorner.x - firstCorner.x);
    if (eyeWidth < 0.001) return false;

    const irisPosition =
      (iris.x - Math.min(firstCorner.x, secondCorner.x)) / eyeWidth;
    return irisPosition >= 0.25 && irisPosition <= 0.75;
  });
}

export function getFaceCenter(landmarks) {
  const facePoints = [1, 10, 152, 234, 454]
    .map((index) => landmarks[index])
    .filter(Boolean);
  if (facePoints.length < 3) return null;

  return {
    x: facePoints.reduce((total, point) => total + point.x, 0) / facePoints.length,
    y: facePoints.reduce((total, point) => total + point.y, 0) / facePoints.length,
  };
}

export function getHeadPoseEstimate(landmarks) {
  const nose = landmarks[1];
  const leftEyeOuter = landmarks[33];
  const leftEyeInner = landmarks[133];
  const rightEyeInner = landmarks[362];
  const rightEyeOuter = landmarks[263];
  if (
    !nose ||
    !leftEyeOuter ||
    !leftEyeInner ||
    !rightEyeInner ||
    !rightEyeOuter
  ) {
    return null;
  }

  const leftEye = {
    x: (leftEyeOuter.x + leftEyeInner.x) / 2,
    y: (leftEyeOuter.y + leftEyeInner.y) / 2,
  };
  const rightEye = {
    x: (rightEyeInner.x + rightEyeOuter.x) / 2,
    y: (rightEyeInner.y + rightEyeOuter.y) / 2,
  };
  const eyeCenterX = (leftEye.x + rightEye.x) / 2;
  const eyeWidth = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
  if (eyeWidth < 0.001) return null;

  return {
    yawDegrees: Math.round(
      (Math.atan2((nose.x - eyeCenterX) * 2, eyeWidth / 2) * 180) / Math.PI
    ),
    rollDegrees: Math.round(
      (Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x) * 180) /
        Math.PI
    ),
  };
}

export function getExpressionActivity(blendshapes) {
  const activityNames = new Set([
    "browInnerUp",
    "browOuterUpLeft",
    "browOuterUpRight",
    "jawOpen",
    "mouthFrownLeft",
    "mouthFrownRight",
    "mouthSmileLeft",
    "mouthSmileRight",
  ]);
  const scores = (blendshapes?.categories || [])
    .filter((category) => activityNames.has(category.categoryName))
    .map((category) => category.score);

  const activity = average(scores);
  return activity == null ? null : Math.round(activity * 100);
}

export function getPostureAlignment(pose) {
  const shoulders = [pose[11], pose[12]];
  const hips = [pose[23], pose[24]];
  if (
    [...shoulders, ...hips].some(
      (landmark) => !landmark || (landmark.visibility ?? 1) < 0.5
    )
  ) {
    return null;
  }

  const shoulderCenterX = (shoulders[0].x + shoulders[1].x) / 2;
  const hipCenterX = (hips[0].x + hips[1].x) / 2;
  const shoulderTilt = Math.abs(shoulders[0].y - shoulders[1].y);
  const torsoOffset = Math.abs(shoulderCenterX - hipCenterX);

  return Math.round(
    100 - Math.min(100, torsoOffset * 250 + shoulderTilt * 150)
  );
}

export function getBodyMovement(previousPose, currentPose) {
  if (!previousPose) return null;
  const indexes = [11, 12, 23, 24];
  const deltas = indexes
    .map((index) => {
      const previous = previousPose[index];
      const current = currentPose[index];
      if (
        !previous ||
        !current ||
        (previous.visibility ?? 1) < 0.5 ||
        (current.visibility ?? 1) < 0.5
      ) {
        return null;
      }

      return Math.hypot(current.x - previous.x, current.y - previous.y);
    })
    .filter((delta) => delta !== null);
  const movement = average(deltas);
  return movement == null ? null : Math.round(Math.min(100, movement * 1000));
}

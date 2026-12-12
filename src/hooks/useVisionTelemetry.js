"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  average,
  getBodyMovement,
  getCameraFacingEstimate,
  getExpressionActivity,
  getFaceCenter,
  getHeadPoseEstimate,
  getPostureAlignment,
} from "@/lib/multimodal/visionTelemetry.mjs";

const EMPTY_METRICS = {
  centerBrightnessProxy: null,
  frameMotionProxy: null,
  faceDetectedPct: null,
  cameraFacingPct: null,
  headYawDegrees: null,
  headRollDegrees: null,
  headMovementIndex: null,
  expressionActivityPct: null,
  postureAlignmentPct: null,
  bodyMovementIndex: null,
};

const WASM_FILES_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm";
const FACE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const POSE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

function createAnalysisState() {
  return {
    sampleCount: 0,
    faceDetections: 0,
    cameraFacingFrames: 0,
    headYawValues: [],
    headRollValues: [],
    headMovements: [],
    expressionActivities: [],
    postureAlignments: [],
    bodyMovements: [],
    previousFaceCenter: null,
    previousPose: null,
  };
}

export function useVisionTelemetry(videoRef, isEnabled = true) {
  const metricsRef = useRef({ ...EMPTY_METRICS });
  const processingStatusRef = useRef("unavailable");
  const analysisStateRef = useRef(createAnalysisState());

  const resetMetrics = useCallback(() => {
    metricsRef.current = { ...EMPTY_METRICS };
    analysisStateRef.current = createAnalysisState();
  }, []);

  useEffect(() => {
    metricsRef.current = { ...EMPTY_METRICS };
    processingStatusRef.current = isEnabled ? "loading" : "unavailable";
    analysisStateRef.current = createAnalysisState();
    if (!isEnabled || typeof window === "undefined") return;

    let active = true;
    let timerId;
    let faceLandmarker;
    let poseLandmarker;
    let previousFrame;
    let canvas;
    let canvasContext;
    let motionHistory = [];

    const updateSnapshot = (brightness, frameMotion) => {
      const state = analysisStateRef.current;
      metricsRef.current = {
        centerBrightnessProxy: brightness,
        frameMotionProxy: frameMotion,
        faceDetectedPct: Math.round(
          (state.faceDetections / state.sampleCount) * 100
        ),
        cameraFacingPct:
          state.faceDetections > 0
            ? Math.round(
                (state.cameraFacingFrames / state.faceDetections) * 100
              )
            : null,
        headYawDegrees: average(state.headYawValues),
        headRollDegrees: average(state.headRollValues),
        headMovementIndex: average(state.headMovements),
        expressionActivityPct: average(state.expressionActivities),
        postureAlignmentPct: average(state.postureAlignments),
        bodyMovementIndex: average(state.bodyMovements),
      };
    };

    const initialize = async () => {
      try {
        const vision = await import("@mediapipe/tasks-vision");
        const wasmFiles = await vision.FilesetResolver.forVisionTasks(
          WASM_FILES_URL
        );
        faceLandmarker = await vision.FaceLandmarker.createFromOptions(
          wasmFiles,
          {
            baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: "CPU" },
            runningMode: "VIDEO",
            numFaces: 1,
            outputFaceBlendshapes: true,
          }
        );
        poseLandmarker = await vision.PoseLandmarker.createFromOptions(
          wasmFiles,
          {
            baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate: "CPU" },
            runningMode: "VIDEO",
            numPoses: 1,
          }
        );

        if (!active) {
          faceLandmarker.close();
          poseLandmarker.close();
          return;
        }

        canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 48;
        canvasContext = canvas.getContext("2d", { willReadFrequently: true });
        processingStatusRef.current = "available";

        const sampleFrame = () => {
          const video = videoRef?.current;
          if (!active || !video || video.readyState < 2) {
            timerId = window.setTimeout(sampleFrame, 700);
            return;
          }

          try {
            const timestamp = performance.now();
            const faceResult = faceLandmarker.detectForVideo(video, timestamp);
            const poseResult = poseLandmarker.detectForVideo(video, timestamp);
            const landmarks = faceResult.faceLandmarks?.[0] || [];
            const pose = poseResult.landmarks?.[0] || [];
            const state = analysisStateRef.current;
            state.sampleCount += 1;

            if (landmarks.length > 0) {
              state.faceDetections += 1;
              if (getCameraFacingEstimate(landmarks)) {
                state.cameraFacingFrames += 1;
              }
              const headPose = getHeadPoseEstimate(landmarks);
              if (headPose) {
                state.headYawValues.push(headPose.yawDegrees);
                state.headRollValues.push(headPose.rollDegrees);
              }

              const center = getFaceCenter(landmarks);
              if (center && state.previousFaceCenter) {
                state.headMovements.push(
                  Math.round(
                    Math.min(
                      100,
                      Math.hypot(
                        center.x - state.previousFaceCenter.x,
                        center.y - state.previousFaceCenter.y
                      ) * 1000
                    )
                  )
                );
              }
              state.previousFaceCenter = center;

              const expression = getExpressionActivity(
                faceResult.faceBlendshapes?.[0]
              );
              if (expression !== null) state.expressionActivities.push(expression);
            } else {
              state.previousFaceCenter = null;
            }

            const posture = getPostureAlignment(pose);
            if (posture !== null) state.postureAlignments.push(posture);
            const movement = getBodyMovement(state.previousPose, pose);
            if (movement !== null) state.bodyMovements.push(movement);
            state.previousPose = pose;

            let brightness = null;
            let frameMotion = null;
            if (canvasContext) {
              canvasContext.drawImage(video, 0, 0, 64, 48);
              const pixels = canvasContext.getImageData(0, 0, 64, 48).data;
              let lumaTotal = 0;
              let differenceTotal = 0;

              for (let index = 0; index < pixels.length; index += 4) {
                const luma =
                  0.299 * pixels[index] +
                  0.587 * pixels[index + 1] +
                  0.114 * pixels[index + 2];
                lumaTotal += luma;
                if (previousFrame) {
                  const previousLuma =
                    0.299 * previousFrame[index] +
                    0.587 * previousFrame[index + 1] +
                    0.114 * previousFrame[index + 2];
                  differenceTotal += Math.abs(luma - previousLuma);
                }
              }

              brightness = Math.round((lumaTotal / (64 * 48)) * 100) / 100;
              previousFrame = new Uint8ClampedArray(pixels);
              if (state.sampleCount > 1) {
                motionHistory.push(differenceTotal / (64 * 48));
                motionHistory = motionHistory.slice(-20);
                frameMotion =
                  Math.round(
                    (motionHistory.reduce((total, value) => total + value, 0) /
                      motionHistory.length) *
                      100
                  ) / 100;
              }
            }

            updateSnapshot(brightness, frameMotion);
          } catch (error) {
            console.warn("Could not analyze the current camera frame:", error);
          }

          timerId = window.setTimeout(sampleFrame, 700);
        };

        sampleFrame();
      } catch (error) {
        if (active) {
          console.warn("Could not initialize local vision analysis:", error);
          processingStatusRef.current = "error";
          faceLandmarker?.close();
          poseLandmarker?.close();
        }
      }
    };

    initialize();

    return () => {
      active = false;
      window.clearTimeout(timerId);
      faceLandmarker?.close();
      poseLandmarker?.close();
    };
  }, [videoRef, isEnabled]);

  return {
    getSnapshot: useCallback(
      () => ({
        ...metricsRef.current,
        processingStatus: processingStatusRef.current,
        hasSamples: analysisStateRef.current.sampleCount > 0,
      }),
      []
    ),
    resetMetrics,
  };
}

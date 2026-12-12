import assert from "node:assert/strict";
import test from "node:test";
import { isLocalSpeechRecognitionAvailable } from "../../src/lib/multimodal/localSpeechRecognition.mjs";

test("requires local dictation and an already-installed language pack", async () => {
  const recognition = { processLocally: false };
  let availabilityOptions;

  class SpeechRecognition {}
  SpeechRecognition.available = async (options) => {
    availabilityOptions = options;
    return "available";
  };
  SpeechRecognition.install = () => {
    throw new Error("Language pack installation must not be triggered");
  };

  assert.equal(
    await isLocalSpeechRecognitionAvailable(
      SpeechRecognition,
      recognition,
      "en-US"
    ),
    true
  );
  assert.equal(recognition.processLocally, true);
  assert.deepEqual(availabilityOptions, {
    langs: ["en-US"],
    processLocally: true,
    quality: "dictation",
  });
});

test("rejects browsers without the local-only API", async () => {
  const recognition = {};
  class SpeechRecognition {}

  assert.equal(
    await isLocalSpeechRecognitionAvailable(SpeechRecognition, recognition),
    false
  );
});

test("rejects language packs that are unavailable or still downloading", async () => {
  const recognition = { processLocally: false };
  class SpeechRecognition {}
  SpeechRecognition.available = async () => "downloadable";

  assert.equal(
    await isLocalSpeechRecognitionAvailable(SpeechRecognition, recognition),
    false
  );
  assert.equal(recognition.processLocally, true);
});

test("fails closed when the local availability check rejects", async () => {
  const recognition = { processLocally: false };
  class SpeechRecognition {}
  SpeechRecognition.available = async () => {
    throw new Error("Availability unavailable");
  };

  assert.equal(
    await isLocalSpeechRecognitionAvailable(SpeechRecognition, recognition),
    false
  );
});

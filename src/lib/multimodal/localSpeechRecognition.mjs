export async function isLocalSpeechRecognitionAvailable(
  SpeechRecognition,
  recognition,
  lang = "en-US"
) {
  if (
    !SpeechRecognition ||
    typeof SpeechRecognition.available !== "function" ||
    !recognition ||
    !("processLocally" in recognition)
  ) {
    return false;
  }

  try {
    recognition.processLocally = true;
    if (recognition.processLocally !== true) return false;

    const availability = await SpeechRecognition.available({
      langs: [lang],
      processLocally: true,
      quality: "dictation",
    });

    return availability === "available";
  } catch {
    return false;
  }
}

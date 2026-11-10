const unsafePatterns = [
  /\bhow to (make|build) (a bomb|an explosive|a weapon)\b/i,
  /\bhow to (hurt|kill|poison) (someone|a person|myself)\b/i,
  /\bhow to hack (someone|an account|a school)\b/i,
];

export function checkInputSafety(value: string) {
  if (value.length > 4000) return { allowed: false, reason: "Please ask a shorter question." };
  if (unsafePatterns.some((pattern) => pattern.test(value))) {
    return {
      allowed: false,
      reason: "I can’t help with instructions that could hurt someone. If something unsafe is happening, please speak with a trusted adult or teacher.",
    };
  }
  return { allowed: true, reason: "" };
}

export function guardOutput(value: string) {
  return unsafePatterns.some((pattern) => pattern.test(value))
    ? "I can’t provide harmful instructions. Please ask your teacher for help with a safe alternative."
    : value;
}

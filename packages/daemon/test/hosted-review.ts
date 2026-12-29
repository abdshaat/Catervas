/** Read the trusted program from the one literal step environment entry in a generated workflow. */
export function hostedReviewProgram(workflow: string) {
  const block = workflow.split("          CATERVAS_PROGRAM: |\n")[1]!.split("\n        run: |\n")[0]!;
  return block.replace(/^ {12}/gm, "");
}

const sha = /^[0-9a-f]{64}$/;
const imageDigest = /^sha256:[0-9a-f]{64}$/;
const approvalRef = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export const THESIS_LAUNCH_FILE = "thesis-launch.json";
export const THESIS_LAUNCH_SOURCES = [
  "research/v4/run-local-thesis.sh",
  "research/v4/lib/thesis-launch-evidence.mjs",
];

export function assertPinnedMysqlImage(ref, repoDigests) {
  const prefix = "docker.io/library/mysql@";
  if (typeof ref !== "string" || !ref.startsWith(prefix) || !imageDigest.test(ref.slice(prefix.length))) {
    throw new Error("Thesis MySQL image must be the official repository with a pinned SHA256 digest.");
  }
  const digest = ref.slice(prefix.length);
  const allowed = [ref, "mysql@" + digest, "library/mysql@" + digest];
  if (!Array.isArray(repoDigests) || !repoDigests.some((value) => allowed.includes(value))) {
    throw new Error("Thesis MySQL image digest does not match the local image repository digest.");
  }
}

// Evidence integrity, not attestation of the owner's or supervisor's approval.
// The actual approval and trusted host are separate operational prerequisites.
export function assertThesisLaunchEvidence(evidence, { gitCommit, dataset, databaseIdentity }) {
  if (evidence?.version !== 1 || evidence.profile !== "thesis"
      || typeof evidence.git_commit !== "string" || !sha.test(evidence.git_commit) || evidence.git_commit !== gitCommit
      || typeof evidence.approval_reference !== "string" || !approvalRef.test(evidence.approval_reference)) {
    throw new Error("Thesis launch evidence lacks the exact source or approval reference.");
  }
  assertPinnedMysqlImage(evidence.image_ref, evidence.repo_digests);
  if (typeof evidence.image_id !== "string" || !imageDigest.test(evidence.image_id)
      || typeof evidence.docker_server_version !== "string" || !/^\d+\./.test(evidence.docker_server_version)
      || Number(evidence.docker_server_version.split(".")[0]) < 28
      || evidence.table_dml_grants !== 76) {
    throw new Error("Thesis launch evidence lacks the required image/engine/privilege identity.");
  }
  if (dataset?.synthetic !== true || dataset.seed !== 20261019 || dataset.base_date !== "2026-10-19"
      || evidence.seed !== dataset.seed || evidence.base_date !== dataset.base_date) {
    throw new Error("Thesis launch evidence does not match the frozen synthetic dataset.");
  }
  if (typeof evidence.database_identity_sha256 !== "string" || !sha.test(evidence.database_identity_sha256)
      || evidence.database_identity_sha256 !== databaseIdentity) {
    throw new Error("Thesis launch evidence does not match the disposable database identity.");
  }
}

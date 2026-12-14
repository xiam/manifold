---------------------------- MODULE Publication ----------------------------
\* paired-prose: docs/DEPLOYMENT.md
\*
\* The archive is packed once. A digest comparison abstracts byte identity
\* against the verified CI artifact. Identity includes package, version,
\* protected tag, source revision and selected destination. Evidence is the
\* owner's authoritative read of both the retired registry and GitHub.
\* This model covers one version and one owner-operated release attempt.
\* A resumed draft may add a missing asset. It cannot rewrite an existing
\* asset. GitHub source export and registry uploads have no transition here.

CONSTANTS CheckTagSource, CheckRecordedApproval, CheckVersionEvidence,
          CheckAttachedBytes, CheckDownload, ForbidReplacement

VARIABLES phase, origin, identityMatches, versionEvidence, authorized,
          bundleMatches, asset, downloadedMatches

vars == <<phase, origin, identityMatches, versionEvidence, authorized,
          bundleMatches, asset, downloadedMatches>>

Origins == {"ordinary", "protected-tag"}
Evidence == {"unused", "legacy", "github", "unavailable"}
Phases == {"prepare", "verified", "retained", "attached", "complete", "stopped"}

Init ==
    /\ phase = "prepare"
    /\ origin \in Origins
    /\ identityMatches \in BOOLEAN
    /\ versionEvidence \in Evidence
    /\ authorized \in BOOLEAN
    /\ bundleMatches \in BOOLEAN
    /\ asset = "none"
    /\ downloadedMatches = FALSE

Verify ==
    /\ phase = "prepare"
    /\ phase' = IF bundleMatches THEN "verified" ELSE "stopped"
    /\ UNCHANGED <<origin, identityMatches, versionEvidence, authorized, bundleMatches,
                   asset, downloadedMatches>>

Retain ==
    /\ phase = "verified"
    /\ phase' = IF ~CheckTagSource \/ (origin = "protected-tag" /\ identityMatches)
                THEN "retained" ELSE "stopped"
    /\ UNCHANGED <<origin, identityMatches, versionEvidence, authorized, bundleMatches,
                   asset, downloadedMatches>>

Attach ==
    /\ phase = "retained"
    /\ IF (authorized \/ ~CheckRecordedApproval) /\ (versionEvidence = "unused" \/ ~CheckVersionEvidence)
          THEN /\ phase' = "attached"
               /\ asset' \in IF CheckAttachedBytes THEN {"verified"} ELSE {"verified", "different"}
          ELSE /\ phase' = "stopped"
               /\ asset' = asset
    /\ UNCHANGED <<origin, identityMatches, versionEvidence, authorized, bundleMatches,
                   downloadedMatches>>

Download ==
    /\ phase = "attached"
    /\ downloadedMatches' \in BOOLEAN
    /\ phase' = IF ~CheckDownload \/ downloadedMatches' THEN "complete" ELSE "stopped"
    /\ UNCHANGED <<origin, identityMatches, versionEvidence, authorized, bundleMatches, asset>>

Replace ==
    /\ ~ForbidReplacement
    /\ asset = "verified"
    /\ asset' = "different"
    /\ UNCHANGED <<phase, origin, identityMatches, versionEvidence, authorized, bundleMatches,
                   downloadedMatches>>

Terminal ==
    /\ phase \in {"complete", "stopped"}
    /\ UNCHANGED vars

Next == Verify \/ Retain \/ Attach \/ Download \/ Replace \/ Terminal
Spec == Init /\ [][Next]_vars

TypeOK ==
    /\ phase \in Phases
    /\ origin \in Origins
    /\ identityMatches \in BOOLEAN
    /\ versionEvidence \in Evidence
    /\ authorized \in BOOLEAN
    /\ bundleMatches \in BOOLEAN
    /\ asset \in {"none", "verified", "different"}
    /\ downloadedMatches \in BOOLEAN

RetentionRequiresProtectedTag ==
    phase \in {"retained", "attached", "complete"} => origin = "protected-tag" /\ identityMatches
AttachmentRequiresAuthorization ==
    asset # "none" => authorized
AttachmentRequiresFreshVersion ==
    asset # "none" => versionEvidence = "unused"
AttachmentUsesVerifiedBytes ==
    asset # "none" => bundleMatches /\ asset = "verified"
CompleteRequiresVerifiedDownload ==
    phase = "complete" => downloadedMatches
NoReplacement == [][asset # "none" => asset' = asset]_vars
=============================================================================

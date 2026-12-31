package main

import (
	"bytes"
	"compress/flate"
	"testing"
)

func kryoString(value string) []byte {
	result := []byte(value)
	if len(result) > 0 {
		result[len(result)-1] |= 0x80
	}
	return append(result, 0x00)
}

func rawDeflate(t *testing.T, payload []byte) []byte {
	t.Helper()
	var output bytes.Buffer
	writer, err := flate.NewWriter(&output, flate.DefaultCompression)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write(payload); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return output.Bytes()
}

func TestInspectProjectMatchesOnlyExactManifestPaths(t *testing.T) {
	payload := append(kryoString("3.8.9"), kryoString("baozha/baozha_02")...)
	payload = append(payload, kryoString("images/hudun/dun_00000.png")...)
	source := rawDeflate(t, payload)

	report, err := inspectProject(source, []string{"baozha/baozha_02", "missing/path"})
	if err != nil {
		t.Fatal(err)
	}
	if report.ProjectVersion != "3.8.9" {
		t.Fatalf("version = %q, want 3.8.9", report.ProjectVersion)
	}
	if report.MatchedMissingPathCount != 1 {
		t.Fatalf("matched = %d, want 1", report.MatchedMissingPathCount)
	}
	if report.UnmatchedMissingPathCount != 1 {
		t.Fatalf("unmatched = %d, want 1", report.UnmatchedMissingPathCount)
	}
	if report.MatchedMissingPaths[0].MatchedString != "baozha/baozha_02" {
		t.Fatalf("unexpected match: %#v", report.MatchedMissingPaths[0])
	}
}

func TestInspectProjectReportsShortEncodedPathWithoutClaimingItAsExactMatch(t *testing.T) {
	payload := append(kryoString("3.8.9"), kryoString("xx")...)
	report, err := inspectProject(rawDeflate(t, payload), []string{"xx"})
	if err != nil {
		t.Fatal(err)
	}
	if report.MatchedMissingPathCount != 0 {
		t.Fatalf("matched = %d, want 0; the pinned scanner filters strings shorter than 3", report.MatchedMissingPathCount)
	}
	if len(report.ShortPathEvidence) != 1 || report.ShortPathEvidence[0].EncodedTokenOccurrences != 1 {
		t.Fatalf("short-path evidence = %#v, want one encoded xx token", report.ShortPathEvidence)
	}
}

func TestInspectProjectDoesNotTreatSubstringsAsExactPaths(t *testing.T) {
	payload := append(kryoString("3.8.9"), kryoString("images/baozha/baozha_02.png")...)
	report, err := inspectProject(rawDeflate(t, payload), []string{"baozha/baozha_02"})
	if err != nil {
		t.Fatal(err)
	}
	if report.MatchedMissingPathCount != 0 {
		t.Fatalf("matched = %d, want 0; substring matches must not be inferred", report.MatchedMissingPathCount)
	}
}

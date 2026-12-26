package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path"
	"sort"
	"strings"

	spineparser "github.com/neko233-com/spine233-file-parser"
)

type sourceManifest struct {
	MissingImagePaths []string `json:"missingImagePaths"`
	MissingImagePathCount int `json:"missingImagePathCount"`
}

type pathMatch struct {
	ManifestPath string `json:"manifestPath"`
	MatchedString string `json:"matchedString"`
}

type shortPathEvidence struct {
	ManifestPath string `json:"manifestPath"`
	EncodedTokenOccurrences int `json:"encodedTokenOccurrences"`
}

type projectReport struct {
	ProjectVersion string `json:"projectVersion,omitempty"`
	Compression string `json:"compression"`
	CompressedBytes int `json:"compressedBytes"`
	UncompressedBytes int `json:"uncompressedBytes"`
	ScannedStringCount int `json:"scannedStringCount"`
	PathLikeStrings []string `json:"pathLikeStrings"`
	MissingImagePathCount int `json:"missingImagePathCount"`
	MatchedMissingPathCount int `json:"matchedMissingPathCount"`
	MatchedMissingPaths []pathMatch `json:"matchedMissingPaths"`
	ShortPathEvidence []shortPathEvidence `json:"shortPathEvidence,omitempty"`
	UnmatchedMissingPathCount int `json:"unmatchedMissingPathCount"`
	UnmatchedMissingPathSample []string `json:"unmatchedMissingPathSample"`
	RegionAttachmentParser string `json:"regionAttachmentParser"`
	AnimationParser string `json:"animationParser"`
	BoneParser string `json:"boneParser"`
	Safety string `json:"safety"`
}

func inspectProject(source []byte, missing []string) (projectReport, error) {
	doc, err := spineparser.DeserializeProject(source, spineparser.InspectOptions{
		MaxUncompressedBytes: 64 * 1024 * 1024,
		MaxStrings: 10000,
	})
	if err != nil {
		return projectReport{}, err
	}
	seen := make(map[string]struct{}, len(doc.Inspection.Strings))
	pathLike := make([]string, 0)
	for _, value := range doc.Inspection.Strings {
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		lower := strings.ToLower(value)
		if strings.Contains(value, "/") || strings.Contains(value, "\\") ||
			strings.HasSuffix(lower, ".png") || strings.HasSuffix(lower, ".jpg") ||
			strings.HasSuffix(lower, ".webp") {
			pathLike = append(pathLike, value)
		}
	}
	sort.Strings(pathLike)

	matches := make([]pathMatch, 0)
	unmatched := make([]string, 0)
	shortEvidence := make([]shortPathEvidence, 0)
	for _, sourcePath := range missing {
		if len(sourcePath) < 3 {
			encoded := []byte(sourcePath)
			if len(encoded) > 0 {
				encoded[len(encoded)-1] |= 0x80
			}
			shortEvidence = append(shortEvidence, shortPathEvidence{
				ManifestPath: sourcePath,
				EncodedTokenOccurrences: bytes.Count(doc.Payload, encoded),
			})
		}
		candidates := []string{sourcePath, sourcePath + ".png", sourcePath + ".jpg", sourcePath + ".webp"}
		matched := ""
		for _, candidate := range candidates {
			if _, exists := seen[candidate]; exists {
				matched = candidate
				break
			}
		}
		if matched == "" {
			unmatched = append(unmatched, sourcePath)
		} else {
			matches = append(matches, pathMatch{ManifestPath: sourcePath, MatchedString: matched})
		}
	}

	report := projectReport{
		ProjectVersion: doc.Inspection.SpineVersion,
		Compression: doc.Inspection.Compression,
		CompressedBytes: doc.Inspection.CompressedBytes,
		UncompressedBytes: doc.Inspection.UncompressedBytes,
		ScannedStringCount: len(doc.Inspection.Strings),
		PathLikeStrings: pathLike,
		MissingImagePathCount: len(missing),
		MatchedMissingPathCount: len(matches),
		MatchedMissingPaths: matches,
		ShortPathEvidence: shortEvidence,
		UnmatchedMissingPathCount: len(unmatched),
		UnmatchedMissingPathSample: unmatched,
		Safety: "Read-only string inventory. A string match is not proof that the matching texture pixels were recovered.",
	}
	report.RegionAttachmentParser = "not exposed by the pinned parser version; no region-to-atlas coordinates are inferred"
	if directory, parseErr := spineparser.DiscoverProjectAnimations(doc.Payload); parseErr == nil {
		report.AnimationParser = fmt.Sprintf("parsed %d animation records (%s)", directory.Count, directory.Format)
	} else {
		report.AnimationParser = "unsupported or unproven for this project layout: " + parseErr.Error()
	}
	if directory, parseErr := spineparser.DiscoverProjectBones(doc.Payload); parseErr == nil {
		report.BoneParser = fmt.Sprintf("parsed %d bones (%s)", directory.Count, directory.Format)
	} else {
		report.BoneParser = "unsupported or unproven for this project layout: " + parseErr.Error()
	}
	return report, nil
}

func main() {
	projectPath := flag.String("project", "", "path to the .spine project")
	manifestPath := flag.String("manifest", "", "path to source-image manifest JSON")
	outputPath := flag.String("output", "", "path for JSON report")
	payloadOutput := flag.String("payload-output", "", "path for bounded decompressed project payload evidence")
	flag.Parse()
	if *projectPath == "" || *manifestPath == "" || *outputPath == "" || *payloadOutput == "" {
		fmt.Fprintln(os.Stderr, "project, manifest, output, and payload-output are required")
		os.Exit(2)
	}
	source, err := os.ReadFile(*projectPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	manifestBytes, err := os.ReadFile(*manifestPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	var manifest sourceManifest
	if err := json.Unmarshal(manifestBytes, &manifest); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if len(manifest.MissingImagePaths) == 0 {
		fmt.Fprintln(os.Stderr, "manifest contains no missing image paths")
		os.Exit(1)
	}
	report, err := inspectProject(source, manifest.MissingImagePaths)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := os.MkdirAll(path.Dir(*outputPath), 0o755); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := os.MkdirAll(path.Dir(*payloadOutput), 0o755); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	doc, err := spineparser.DeserializeProject(source, spineparser.InspectOptions{
		MaxUncompressedBytes: 64 * 1024 * 1024,
		MaxStrings: 10000,
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if len(doc.Payload) == 0 || len(doc.Payload) > 64*1024*1024 {
		fmt.Fprintln(os.Stderr, "decompressed payload size is outside the 1..64 MiB evidence limit")
		os.Exit(1)
	}
	if err := os.WriteFile(*payloadOutput, doc.Payload, 0o600); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	digest := sha256.Sum256(doc.Payload)
	fmt.Printf("decompressed_payload_bytes=%d sha256=%s\\n", len(doc.Payload), hex.EncodeToString(digest[:]))
	encoded, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	encoded = append(encoded, '\n')
	if err := os.WriteFile(*outputPath, encoded, 0o644); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println(string(encoded))
}

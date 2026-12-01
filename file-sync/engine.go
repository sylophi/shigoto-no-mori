package main

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/mutagen-io/mutagen/pkg/encoding"
	"github.com/mutagen-io/mutagen/pkg/filesystem"
	"github.com/mutagen-io/mutagen/pkg/housekeeping"
	"github.com/mutagen-io/mutagen/pkg/identifier"
	"github.com/mutagen-io/mutagen/pkg/logging"
	"github.com/mutagen-io/mutagen/pkg/selection"
	"github.com/mutagen-io/mutagen/pkg/synchronization"
	"github.com/mutagen-io/mutagen/pkg/synchronization/core"
	"github.com/mutagen-io/mutagen/pkg/synchronization/core/ignore"
	"github.com/mutagen-io/mutagen/pkg/synchronization/endpoint/remote"
	_ "github.com/mutagen-io/mutagen/pkg/synchronization/protocols/local"
	urlpkg "github.com/mutagen-io/mutagen/pkg/url"
)

const (
	mirrorParamProjectID       = "projectId"
	mirrorParamWorktreeID      = "worktreeId"
	mirrorParamLocalWorktreeID = "localWorktreeId"
)

// Mutagen's VCS ignore covers .git directories, not linked worktree or submodule .git pointer files.
const mirrorGitPointerIgnore = ".git"

const mirrorLegacyGitPointerIgnore = "/.git"

const mirrorGatewayTimeout = 30 * time.Second

type stdioStream struct {
	in  io.ReadCloser
	out io.WriteCloser
}

func (s stdioStream) Read(p []byte) (int, error)  { return s.in.Read(p) }
func (s stdioStream) Write(p []byte) (int, error) { return s.out.Write(p) }
func (s stdioStream) Close() error {
	inErr, outErr := s.in.Close(), s.out.Close()
	return cmp.Or(inErr, outErr)
}

type mirrorPreface struct {
	Token           string `json:"token"`
	DeviceID        string `json:"deviceId"`
	ProjectID       string `json:"projectId"`
	WorktreeID      string `json:"worktreeId"`
	LocalWorktreeID string `json:"localWorktreeId,omitempty"`
}

const mirrorGatewayTokenEnv = "SM_MIRROR_GATEWAY_TOKEN"

type mirrorGatewayHandler struct {
	gateway string
}

func (h mirrorGatewayHandler) Connect(
	ctx context.Context,
	logger *logging.Logger,
	u *urlpkg.URL,
	_ string,
	session string,
	version synchronization.Version,
	configuration *synchronization.Configuration,
	alpha bool,
) (synchronization.Endpoint, error) {
	dialer := net.Dialer{Timeout: mirrorGatewayTimeout}
	conn, err := dialer.DialContext(ctx, "tcp", h.gateway)
	if err != nil {
		return nil, fmt.Errorf("mirror gateway unreachable: %w", err)
	}
	// Mutagen's handshake reads have no deadline, so cancel must close conn to unblock shutdown.
	stopWatching := context.AfterFunc(ctx, func() { conn.Close() })
	defer stopWatching()
	preface := mirrorPreface{
		Token:           os.Getenv(mirrorGatewayTokenEnv),
		DeviceID:        u.Host,
		ProjectID:       u.Parameters[mirrorParamProjectID],
		WorktreeID:      u.Parameters[mirrorParamWorktreeID],
		LocalWorktreeID: u.Parameters[mirrorParamLocalWorktreeID],
	}
	if err := conn.SetDeadline(time.Now().Add(mirrorGatewayTimeout)); err != nil {
		conn.Close()
		return nil, err
	}
	if err := json.NewEncoder(conn).Encode(preface); err != nil {
		conn.Close()
		return nil, fmt.Errorf("mirror gateway preface: %w", err)
	}
	// Unbuffered so bytes after "ok\n" stay in conn for Mutagen's handshake.
	answer, err := readLineUnbuffered(conn)
	if err != nil {
		conn.Close()
		return nil, fmt.Errorf("mirror gateway answer: %w", err)
	}
	if answer != "ok" {
		conn.Close()
		return nil, errors.New(strings.TrimPrefix(answer, "error "))
	}
	if err := conn.SetDeadline(time.Time{}); err != nil {
		conn.Close()
		return nil, err
	}
	// NewEndpoint owns the conn from here, closing it on failure too.
	return remote.NewEndpoint(logger, conn, u.Path, session, version, configuration, alpha)
}

func isGitPointerIgnore(pattern string) bool {
	return pattern == mirrorGitPointerIgnore || pattern == mirrorLegacyGitPointerIgnore
}

func readLineUnbuffered(r io.Reader) (string, error) {
	var line []byte
	buf := make([]byte, 1)
	for {
		n, err := r.Read(buf)
		if n == 1 {
			if buf[0] == '\n' {
				return strings.TrimRight(string(line), "\r"), nil
			}
			line = append(line, buf[0])
			if len(line) > 4096 {
				return "", errors.New("line too long")
			}
		}
		if err != nil {
			return "", err
		}
	}
}

type mirrorRequest struct {
	ID              string            `json:"id"`
	Op              string            `json:"op"`
	LocalRoot       string            `json:"localRoot,omitempty"`
	DeviceID        string            `json:"deviceId,omitempty"`
	ProjectID       string            `json:"projectId,omitempty"`
	WorktreeID      string            `json:"worktreeId,omitempty"`
	RemoteRoot      string            `json:"remoteRoot,omitempty"`
	Name            string            `json:"name,omitempty"`
	Labels          map[string]string `json:"labels,omitempty"`
	LocalWorktreeID string            `json:"localWorktreeId,omitempty"`
	Ignores         []string          `json:"ignores,omitempty"`
	Direction       string            `json:"direction,omitempty"`
	Session         string            `json:"session,omitempty"`
}

type mirrorResponse struct {
	ID      string `json:"id"`
	OK      bool   `json:"ok"`
	Session string `json:"session,omitempty"`
	Error   string `json:"error,omitempty"`
}

type mirrorStateDoc struct {
	Event    string               `json:"event"`
	Sessions []mirrorSessionState `json:"sessions"`
}

type mirrorSessionState struct {
	Session           string              `json:"session"`
	Name              string              `json:"name"`
	Labels            map[string]string   `json:"labels"`
	LocalRoot         string              `json:"localRoot"`
	DeviceID          string              `json:"deviceId"`
	ProjectID         string              `json:"projectId"`
	WorktreeID        string              `json:"worktreeId"`
	RemoteRoot        string              `json:"remoteRoot"`
	LocalWorktreeID   string              `json:"localWorktreeId"`
	Paused            bool                `json:"paused"`
	Ignores           []string            `json:"ignores"`
	CreatedAt         int64               `json:"createdAt"`
	Status            string              `json:"status"`
	StatusText        string              `json:"statusText"`
	LastError         string              `json:"lastError,omitempty"`
	SuccessfulCycles  uint64              `json:"successfulCycles"`
	Conflicts         []mirrorConflict    `json:"conflicts"`
	ExcludedConflicts uint64              `json:"excludedConflicts"`
	Local             mirrorEndpointState `json:"local"`
	Remote            mirrorEndpointState `json:"remote"`
}

type mirrorEndpointState struct {
	Connected        bool            `json:"connected"`
	Scanned          bool            `json:"scanned"`
	Files            uint64          `json:"files"`
	Problems         []mirrorProblem `json:"problems"`
	ExcludedProblems uint64          `json:"excludedProblems"`
	Staging          *mirrorStaging  `json:"staging,omitempty"`
}

type mirrorProblem struct {
	Path  string `json:"path"`
	Error string `json:"error"`
}

type mirrorStaging struct {
	Path         string `json:"path"`
	ReceivedSize uint64 `json:"receivedSize"`
	ExpectedSize uint64 `json:"expectedSize"`
}

type mirrorConflict struct {
	Root          string         `json:"root"`
	LocalChanges  []mirrorChange `json:"localChanges"`
	RemoteChanges []mirrorChange `json:"remoteChanges"`
}

type mirrorChange struct {
	Path string `json:"path"`
	Kind string `json:"kind"`
}

func runMirrorDaemon(ctx context.Context, in io.Reader, out io.Writer, gateway, dataDir string, logOut io.Writer) error {
	if gateway == "" {
		return errors.New("daemon needs --gateway <host:port>")
	}
	if dataDir == "" {
		return errors.New("daemon needs --data-dir <dir>")
	}
	if err := os.Setenv("MUTAGEN_DATA_DIRECTORY", dataDir); err != nil {
		return err
	}
	go housekeeping.Housekeep()
	// Mutagen validates protocols against a fixed enum, so we reuse the unused SSH slot for the gateway.
	// Must register before NewManager loads persisted sessions.
	synchronization.ProtocolHandlers[urlpkg.Protocol_SSH] = mirrorGatewayHandler{gateway: gateway}
	holdGitOnLocalEndpoints()

	relabelV2Sessions(dataDir, logOut)
	logger := logging.NewLogger(logging.LevelWarn, logOut)
	manager, err := synchronization.NewManager(logger)
	if err != nil {
		return fmt.Errorf("mirror manager: %w", err)
	}
	defer manager.Shutdown()

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	emitter := &lineEmitter{w: out}
	emitter.emit(map[string]any{"event": "ready"})
	stateDone := make(chan error, 1)
	go func() { stateDone <- streamMirrorState(ctx, manager, emitter) }()

	var pending sync.WaitGroup
	var opening sync.Mutex
	closed := false
	// Scanner.Scan ignores ctx, so run it in a goroutine and abandon it on exit.
	readerDone := make(chan error, 1)
	go func() {
		scanner := bufio.NewScanner(in)
		scanner.Buffer(make([]byte, 0, 64*1024), 4<<20)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			var req mirrorRequest
			if err := json.Unmarshal([]byte(line), &req); err != nil {
				emitter.emit(mirrorResponse{OK: false, Error: "malformed request: " + err.Error()})
				continue
			}
			opening.Lock()
			if closed {
				opening.Unlock()
				break
			}
			pending.Go(func() {
				emitter.emit(handleMirrorRequest(ctx, manager, req))
			})
			opening.Unlock()
		}
		readerDone <- scanner.Err()
	}()
	var ended error
	stateEnded := false
	select {
	case ended = <-readerDone:
	case ended = <-stateDone:
		stateEnded = true
		if ended != nil {
			ended = fmt.Errorf("mirror state: %w", ended)
		}
	case <-ctx.Done():
	}
	cancel()
	opening.Lock()
	closed = true
	opening.Unlock()
	pending.Wait()
	if !stateEnded {
		<-stateDone
	}
	return ended
}

func relabelV2Sessions(dataDir string, logOut io.Writer) {
	dir := filepath.Join(dataDir, filesystem.MutagenSynchronizationSessionsDirectoryName)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if !identifier.IsValid(entry.Name()) {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		session := &synchronization.Session{}
		if err := encoding.LoadAndUnmarshalProtobuf(path, session); err != nil {
			fmt.Fprintf(logOut, "file-sync: relabel: %s: %v\n", entry.Name(), err)
			continue
		}
		mode, relabel := v2Mode(session.Labels)
		if relabel {
			delete(session.Labels, "copySide")
			delete(session.Labels, "mirrorBranch")
			delete(session.Labels, "transfer")
			session.Labels["mode"] = mode
		}
		unanchored := unanchorGitPointer(session.Configuration)
		if !relabel && !unanchored {
			continue
		}
		if err := encoding.MarshalAndSaveProtobuf(path, session); err != nil {
			fmt.Fprintf(logOut, "file-sync: relabel: %s: %v\n", entry.Name(), err)
		}
	}
}

func unanchorGitPointer(configuration *synchronization.Configuration) bool {
	for i, pattern := range configuration.GetIgnores() {
		if pattern == mirrorLegacyGitPointerIgnore {
			configuration.Ignores[i] = mirrorGitPointerIgnore
			return true
		}
	}
	return false
}

func v2Mode(labels map[string]string) (string, bool) {
	if _, ok := labels["mode"]; ok {
		return "", false
	}
	if token, ok := labels["transfer"]; ok {
		return "transfer-" + token, true
	}
	if labels["copySide"] != "remote" {
		return "", false
	}
	if labels["mirrorBranch"] == "1" {
		return "mirror-branch", true
	}
	return "mirror", true
}

func handleMirrorRequest(ctx context.Context, manager *synchronization.Manager, req mirrorRequest) mirrorResponse {
	respond := func(session string, err error) mirrorResponse {
		if err != nil {
			return mirrorResponse{ID: req.ID, OK: false, Error: err.Error()}
		}
		return mirrorResponse{ID: req.ID, OK: true, Session: session}
	}
	one := func() *selection.Selection {
		return &selection.Selection{Specifications: []string{req.Session}}
	}
	switch req.Op {
	case "create":
		id, err := createMirrorSession(ctx, manager, req)
		return respond(id, err)
	case "terminate":
		return respond(req.Session, manager.Terminate(ctx, one(), ""))
	case "pause":
		return respond(req.Session, manager.Pause(ctx, one(), ""))
	case "resume":
		return respond(req.Session, manager.Resume(ctx, one(), ""))
	default:
		return respond("", fmt.Errorf("unknown op %q", req.Op))
	}
}

func createMirrorSession(ctx context.Context, manager *synchronization.Manager, req mirrorRequest) (string, error) {
	switch {
	case req.LocalRoot == "":
		return "", errors.New("create needs localRoot")
	case req.DeviceID == "":
		return "", errors.New("create needs deviceId")
	case req.RemoteRoot == "":
		return "", errors.New("create needs remoteRoot")
	}
	if err := validateMirrorLabels(req.Labels); err != nil {
		return "", err
	}
	local := &urlpkg.URL{
		Kind:     urlpkg.Kind_Synchronization,
		Protocol: urlpkg.Protocol_Local,
		Path:     req.LocalRoot,
	}
	remote := &urlpkg.URL{
		Kind:     urlpkg.Kind_Synchronization,
		Protocol: urlpkg.Protocol_SSH,
		Host:     req.DeviceID,
		Path:     req.RemoteRoot,
		Parameters: map[string]string{
			mirrorParamProjectID:       req.ProjectID,
			mirrorParamWorktreeID:      req.WorktreeID,
			mirrorParamLocalWorktreeID: req.LocalWorktreeID,
		},
	}
	// Keep .git last so a repo .gitignore negation like "!.git*" cannot override it.
	ignores := make([]string, 0, 1+len(req.Ignores))
	for _, pattern := range req.Ignores {
		if pattern == "" || isGitPointerIgnore(pattern) {
			continue
		}
		ignores = append(ignores, pattern)
	}
	ignores = append(ignores, mirrorGitPointerIgnore)
	alpha, beta := local, remote
	mode := core.SynchronizationMode_SynchronizationModeTwoWaySafe
	switch req.Direction {
	case "":
	case "pull":
		alpha, beta = remote, local
		mode = core.SynchronizationMode_SynchronizationModeOneWaySafe
	case "push":
		mode = core.SynchronizationMode_SynchronizationModeOneWaySafe
	case "replica":
		mode = core.SynchronizationMode_SynchronizationModeOneWayReplica
	default:
		return "", fmt.Errorf("unknown direction %q (pull, push or replica, or none for a mirror)", req.Direction)
	}
	configuration := &synchronization.Configuration{
		SynchronizationMode: mode,
		IgnoreVCSMode:       ignore.IgnoreVCSMode_IgnoreVCSModeIgnore,
		Ignores:             ignores,
	}
	return manager.Create(
		ctx,
		alpha, beta,
		configuration, &synchronization.Configuration{}, &synchronization.Configuration{},
		mirrorSessionName(req.Name),
		req.Labels,
		false,
		"",
	)
}

// Mutagen rejects invalid labels on load and drops the session, so fail here instead of rewriting identity labels.
func validateMirrorLabels(labels map[string]string) error {
	for key, value := range labels {
		if err := selection.EnsureLabelKeyValid(key); err != nil {
			return fmt.Errorf("label %q: %w", key, err)
		}
		if err := selection.EnsureLabelValueValid(value); err != nil {
			return fmt.Errorf("label %q value %q: %w", key, value, err)
		}
	}
	return nil
}

// Mutagen validates names on load and drops sessions with invalid names.
func mirrorSessionName(name string) string {
	var out []rune
	lastDash := false
	for _, r := range name {
		switch {
		case unicode.IsLetter(r) || unicode.IsNumber(r):
			out = append(out, r)
			lastDash = false
		case !lastDash && len(out) > 0:
			out = append(out, '-')
			lastDash = true
		}
	}
	for len(out) > 0 && out[len(out)-1] == '-' {
		out = out[:len(out)-1]
	}
	if len(out) == 0 {
		return ""
	}
	if !unicode.IsLetter(out[0]) {
		out = append([]rune("m-"), out...)
	}
	out = out[:min(len(out), 64)]
	// Also rejects UUID-shaped names and Mutagen reserved words.
	if selection.EnsureNameValid(string(out)) != nil {
		out = append([]rune("m-"), out...)
		out = out[:min(len(out), 64)]
	}
	return string(out)
}

const mirrorStateMinInterval = 200 * time.Millisecond

func streamMirrorState(ctx context.Context, manager *synchronization.Manager, emitter *lineEmitter) error {
	var index uint64
	var last []byte
	var lastPoll time.Time
	for {
		// Throttle ahead of List so Mutagen's per-file staging ticks cost at most one marshal per interval.
		if wait := mirrorStateMinInterval - time.Since(lastPoll); wait > 0 {
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(wait):
			}
		}
		next, states, err := manager.List(ctx, &selection.Selection{All: true}, index)
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		index = next
		doc := mirrorStateDoc{Event: "state", Sessions: make([]mirrorSessionState, 0, len(states))}
		for _, state := range states {
			doc.Sessions = append(doc.Sessions, mirrorSessionStateOf(state))
		}
		// Mutagen lists sessions from a map, so sort for deterministic dedup.
		slices.SortFunc(doc.Sessions, func(a, b mirrorSessionState) int {
			return cmp.Compare(a.Session, b.Session)
		})
		encoded, _ := json.Marshal(doc)
		lastPoll = time.Now()
		if bytes.Equal(encoded, last) {
			continue
		}
		last = encoded
		emitter.emitRaw(encoded)
	}
}

func mirrorSessionStateOf(state *synchronization.State) mirrorSessionState {
	session := state.Session
	labels := session.Labels
	if labels == nil {
		labels = map[string]string{}
	}
	ignores := []string{}
	for _, pattern := range session.Configuration.GetIgnores() {
		if !isGitPointerIgnore(pattern) {
			ignores = append(ignores, pattern)
		}
	}
	local, remote := session.Alpha, session.Beta
	localState, remoteState := state.AlphaState, state.BetaState
	localSide := func(c *core.Conflict) []*core.Change { return c.AlphaChanges }
	remoteSide := func(c *core.Conflict) []*core.Change { return c.BetaChanges }
	if session.Alpha.Protocol != urlpkg.Protocol_Local {
		local, remote = remote, local
		localState, remoteState = remoteState, localState
		localSide, remoteSide = remoteSide, localSide
	}
	out := mirrorSessionState{
		Session:           session.Identifier,
		Name:              session.Name,
		Labels:            labels,
		LocalRoot:         local.Path,
		DeviceID:          remote.Host,
		ProjectID:         remote.Parameters[mirrorParamProjectID],
		WorktreeID:        remote.Parameters[mirrorParamWorktreeID],
		LocalWorktreeID:   remote.Parameters[mirrorParamLocalWorktreeID],
		RemoteRoot:        remote.Path,
		Paused:            session.Paused,
		Ignores:           ignores,
		CreatedAt:         session.CreationTime.AsTime().UnixMilli(),
		Status:            mirrorStatusCode(state.Status),
		StatusText:        state.Status.Description(),
		LastError:         state.LastError,
		SuccessfulCycles:  state.SuccessfulCycles,
		Conflicts:         make([]mirrorConflict, 0, len(state.Conflicts)),
		ExcludedConflicts: state.ExcludedConflicts,
		Local:             mirrorEndpointStateOf(localState, remoteState),
		Remote:            mirrorEndpointStateOf(remoteState, localState),
	}
	for _, conflict := range state.Conflicts {
		out.Conflicts = append(out.Conflicts, mirrorConflict{
			Root:          conflict.Root,
			LocalChanges:  mirrorChangesOf(localSide(conflict)),
			RemoteChanges: mirrorChangesOf(remoteSide(conflict)),
		})
	}
	return out
}

func mirrorEndpointStateOf(state, other *synchronization.EndpointState) mirrorEndpointState {
	out := mirrorEndpointState{
		Connected:        state.Connected,
		Scanned:          state.Scanned,
		Files:            state.Files + state.SymbolicLinks,
		Problems:         make([]mirrorProblem, 0, len(state.ScanProblems)+len(state.TransitionProblems)),
		ExcludedProblems: state.ExcludedScanProblems + state.ExcludedTransitionProblems,
	}
	for _, problem := range state.ScanProblems {
		out.Problems = append(out.Problems, mirrorProblem{Path: problem.Path, Error: problem.Error})
	}
	for _, problem := range state.TransitionProblems {
		out.Problems = append(out.Problems, mirrorProblem{Path: problem.Path, Error: problem.Error})
	}
	if progress := state.StagingProgress; progress != nil {
		var beyond uint64
		if other.TotalFileSize > state.TotalFileSize {
			beyond = other.TotalFileSize - state.TotalFileSize
		}
		out.Staging = &mirrorStaging{
			Path:         progress.Path,
			ReceivedSize: progress.TotalReceivedSize,
			ExpectedSize: max(beyond, progress.TotalReceivedSize),
		}
	}
	return out
}

func mirrorChangesOf(changes []*core.Change) []mirrorChange {
	out := make([]mirrorChange, 0, len(changes))
	for _, change := range changes {
		kind := "modified"
		switch {
		case change.Old == nil && change.New != nil:
			kind = "created"
		case change.Old != nil && change.New == nil:
			kind = "deleted"
		}
		out = append(out, mirrorChange{Path: change.Path, Kind: kind})
	}
	return out
}

var mirrorStatusCodes = map[synchronization.Status]string{
	synchronization.Status_Disconnected:           "disconnected",
	synchronization.Status_HaltedOnRootEmptied:    "halted-on-root-emptied",
	synchronization.Status_HaltedOnRootDeletion:   "halted-on-root-deletion",
	synchronization.Status_HaltedOnRootTypeChange: "halted-on-root-type-change",
	synchronization.Status_ConnectingAlpha:        "connecting-local",
	synchronization.Status_ConnectingBeta:         "connecting-remote",
	synchronization.Status_Watching:               "watching",
	synchronization.Status_Scanning:               "scanning",
	synchronization.Status_WaitingForRescan:       "waiting-for-rescan",
	synchronization.Status_Reconciling:            "reconciling",
	synchronization.Status_StagingAlpha:           "staging-local",
	synchronization.Status_StagingBeta:            "staging-remote",
	synchronization.Status_Transitioning:          "transitioning",
	synchronization.Status_Saving:                 "saving",
}

func mirrorStatusCode(status synchronization.Status) string {
	return cmp.Or(mirrorStatusCodes[status], "unknown")
}

type lineEmitter struct {
	mu sync.Mutex
	w  io.Writer
}

func (e *lineEmitter) emit(value any) {
	data, _ := json.Marshal(value)
	e.emitRaw(data)
}

func (e *lineEmitter) emitRaw(data []byte) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.w.Write(append(data, '\n'))
}

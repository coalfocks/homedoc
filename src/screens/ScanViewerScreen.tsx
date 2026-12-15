import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Text } from '@rneui/themed';
import { RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useAuth } from '../contexts/AuthContext';
import { useAllNotes } from '../hooks/useData';
import {
  AnnotationInput,
  createAnnotation,
  deleteAnnotation,
  getScanSignedUrl,
  listAnnotations,
  mapScanError,
  ScanAnnotation,
  ScanCategory,
  SCAN_CATEGORIES,
  updateAnnotation,
  Vector3,
} from '../lib/scans';
import { ScanViewer, ScanViewerHandle } from '../components/ScanViewer';
import { ViewerEvent } from '../viewer/messages';
import { showDialog } from '../utils/dialogs';
import { theme } from '../utils/theme';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'ScanViewer'>;
  route: RouteProp<RootStackParamList, 'ScanViewer'>;
};

const categoryColors: Record<ScanCategory, string> = {
  note: '#2E6F95',
  plumbing: '#2C8FB5',
  electrical: '#D9A441',
  structural: '#C8553D',
  hvac: '#3F7F68',
  other: '#817266',
};

const ScanViewerScreen: React.FC<Props> = ({ route }) => {
  const { scan } = route.params;
  const { user } = useAuth();
  const { notes } = useAllNotes(user?.id);
  const { width } = useWindowDimensions();
  const viewerRef = useRef<ScanViewerHandle | null>(null);
  const [viewerReady, setViewerReady] = useState(false);
  const [modelLoading, setModelLoading] = useState(true);
  const [url, setUrl] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<ScanAnnotation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [placeMode, setPlaceMode] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ScanAnnotation | null>(null);
  const [position, setPosition] = useState<Vector3 | null>(null);
  const [normal, setNormal] = useState<Vector3 | null>(null);
  const [category, setCategory] = useState<ScanCategory>('note');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [noteId, setNoteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isWide = width >= 800;
  const propertyNotes = useMemo(
    () =>
      notes.filter((note) => note.areas?.properties?.id === scan.property_id),
    [notes, scan.property_id],
  );

  const refresh = useCallback(async () => {
    try {
      setError(null);
      setAnnotations(await listAnnotations(scan.id));
    } catch (requestError) {
      setError(mapScanError(requestError).message);
    }
  }, [scan.id]);

  useEffect(() => {
    void (async () => {
      try {
        const [signed] = await Promise.all([
          getScanSignedUrl(scan.storage_path),
          refresh(),
        ]);
        setUrl(signed);
      } catch (requestError) {
        setError(mapScanError(requestError).message);
        setModelLoading(false);
      }
    })();
  }, [refresh, scan.storage_path]);

  useEffect(() => {
    if (viewerReady && url) viewerRef.current?.send({ type: 'loadModel', url });
  }, [viewerReady, url]);
  useEffect(() => {
    viewerRef.current?.send({
      type: 'setPins',
      pins: annotations.map((item) => ({
        id: item.id,
        category: item.category,
        position: {
          x: item.position_x,
          y: item.position_y,
          z: item.position_z,
        },
      })),
    });
  }, [annotations, viewerReady]);
  useEffect(() => {
    viewerRef.current?.send({
      type: 'setMode',
      mode: placeMode ? 'place' : 'view',
    });
  }, [placeMode, viewerReady]);

  const resetForm = () => {
    setEditing(null);
    setPosition(null);
    setNormal(null);
    setCategory('note');
    setTitle('');
    setBody('');
    setNoteId(null);
    setFormOpen(false);
  };
  const openEdit = (item: ScanAnnotation) => {
    setEditing(item);
    setPosition({ x: item.position_x, y: item.position_y, z: item.position_z });
    setNormal(
      item.normal_x === null
        ? null
        : { x: item.normal_x!, y: item.normal_y!, z: item.normal_z! },
    );
    setCategory(item.category);
    setTitle(item.title);
    setBody(item.body || '');
    setNoteId(item.note_id);
    setFormOpen(true);
  };
  const onViewerEvent = (event: ViewerEvent) => {
    if (event.type === 'ready') {
      setViewerReady(true);
      if (event.modelLoaded) setModelLoading(false);
    } else if (event.type === 'error') {
      setError(event.message);
      setModelLoading(false);
    } else if (event.type === 'tapSurface') {
      setPosition(event.position);
      setNormal(event.normal);
      setEditing(null);
      setCategory('note');
      setTitle('');
      setBody('');
      setNoteId(null);
      setFormOpen(true);
      setPlaceMode(false);
    } else if (event.type === 'tapPin') {
      setPanelOpen(true);
      viewerRef.current?.send({ type: 'focusPin', id: event.id });
    }
  };

  const save = async () => {
    if (!user || !position) return;
    const input: AnnotationInput = {
      position,
      normal,
      category,
      title,
      body,
      noteId,
    };
    try {
      setSaving(true);
      setError(null);
      if (editing) await updateAnnotation(editing.id, input);
      else await createAnnotation(scan.id, user.id, input, annotations.length);
      resetForm();
      await refresh();
    } catch (requestError) {
      setError(mapScanError(requestError).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = (item: ScanAnnotation) =>
    showDialog('Delete pin', `Delete “${item.title}”?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteAnnotation(item.id);
            await refresh();
          } catch (requestError) {
            setError(mapScanError(requestError).message);
          }
        },
      },
    ]);

  const panel = (
    <View style={[styles.panel, isWide && styles.panelWide]}>
      <View style={styles.panelHeader}>
        <Text style={styles.panelTitle}>Pins ({annotations.length})</Text>
        {!isWide ? (
          <TouchableOpacity onPress={() => setPanelOpen(false)}>
            <Text style={styles.link}>Hide</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <ScrollView
        style={styles.pinScroll}
        contentContainerStyle={styles.pinList}
      >
        {annotations.length === 0 ? (
          <Text style={styles.empty}>
            No pins yet. Choose Place pin, then tap a surface.
          </Text>
        ) : (
          annotations.map((item) => (
            <TouchableOpacity
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Focus ${item.title}`}
              style={styles.pinCard}
              onPress={() =>
                viewerRef.current?.send({ type: 'focusPin', id: item.id })
              }
            >
              <View
                style={[
                  styles.dot,
                  { backgroundColor: categoryColors[item.category] },
                ]}
              />
              <View style={styles.pinText}>
                <Text style={styles.pinTitle}>{item.title}</Text>
                <Text style={styles.pinMeta}>{item.category}</Text>
              </View>
              <TouchableOpacity
                accessibilityLabel={`Edit ${item.title}`}
                onPress={() => openEdit(item)}
              >
                <Text style={styles.link}>Edit</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityLabel={`Delete ${item.title}`}
                onPress={() => remove(item)}
              >
                <Text style={styles.delete}>Delete</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.screen}>
      <View style={styles.toolbar}>
        <View>
          <Text style={styles.heading}>{scan.name}</Text>
          <Text style={styles.hint}>
            {placeMode
              ? 'Tap a surface to place the pin'
              : 'Drag to orbit • pinch/scroll to zoom • two-finger drag to pan'}
          </Text>
        </View>
        <View style={styles.actions}>
          {!isWide && !panelOpen ? (
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => setPanelOpen(true)}
            >
              <Text style={styles.secondaryText}>Pins</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ selected: placeMode }}
            style={[styles.placeButton, placeMode && styles.placeButtonActive]}
            onPress={() => {
              if (annotations.length >= 500) {
                setError('A scan can have at most 500 annotations.');
                return;
              }
              setPlaceMode((value) => !value);
            }}
          >
            <Text
              style={[styles.placeText, placeMode && styles.placeTextActive]}
            >
              {placeMode ? 'Cancel pin' : 'Place pin'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      {error ? (
        <View style={styles.errorCard}>
          <Text accessibilityRole="alert" style={styles.errorText}>
            {error}
          </Text>
        </View>
      ) : null}
      <View style={[styles.viewerRow, !isWide && styles.viewerColumn]}>
        <View style={styles.viewerWrap}>
          <ScanViewer
            viewerRef={viewerRef}
            onEvent={onViewerEvent}
            style={styles.viewer}
          />
          {modelLoading ? (
            <View style={styles.loadingOverlay}>
              <ActivityIndicator
                size="large"
                color={theme.colors.primary.main}
              />
              <Text style={styles.loadingText}>Loading private 3D scan…</Text>
            </View>
          ) : null}
        </View>
        {panelOpen || isWide ? panel : null}
      </View>

      <Modal
        visible={formOpen}
        transparent
        animationType="fade"
        onRequestClose={resetForm}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>
                {editing ? 'Edit annotation' : 'Add annotation'}
              </Text>
              <Text style={styles.label}>Category</Text>
              <View style={styles.categoryRow}>
                {SCAN_CATEGORIES.map((item) => (
                  <TouchableOpacity
                    key={item}
                    accessibilityState={{ selected: category === item }}
                    style={[
                      styles.category,
                      category === item && {
                        backgroundColor: categoryColors[item],
                      },
                    ]}
                    onPress={() => setCategory(item)}
                  >
                    <Text
                      style={[
                        styles.categoryText,
                        category === item && styles.categoryTextSelected,
                      ]}
                    >
                      {item}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.label}>Title</Text>
              <TextInput
                accessibilityLabel="Annotation title"
                value={title}
                onChangeText={setTitle}
                maxLength={120}
                style={styles.input}
                placeholder="e.g. Main water shutoff"
              />
              <Text style={styles.label}>Details (optional)</Text>
              <TextInput
                accessibilityLabel="Annotation details"
                value={body}
                onChangeText={setBody}
                maxLength={2000}
                multiline
                style={[styles.input, styles.textarea]}
                placeholder="What should someone know here?"
              />
              <Text style={styles.label}>Linked note (optional)</Text>
              <View style={styles.noteRow}>
                <TouchableOpacity
                  style={[
                    styles.noteChip,
                    noteId === null && styles.noteChipSelected,
                  ]}
                  onPress={() => setNoteId(null)}
                >
                  <Text style={styles.noteText}>None</Text>
                </TouchableOpacity>
                {propertyNotes.map((note) => (
                  <TouchableOpacity
                    key={note.id}
                    style={[
                      styles.noteChip,
                      noteId === note.id && styles.noteChipSelected,
                    ]}
                    onPress={() => setNoteId(note.id)}
                  >
                    <Text style={styles.noteText}>{note.title}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.secondaryButton}
                  onPress={resetForm}
                >
                  <Text style={styles.secondaryText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={saving}
                  style={styles.saveButton}
                  onPress={() => void save()}
                >
                  <Text style={styles.saveText}>
                    {saving ? 'Saving…' : 'Save pin'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.background.default,
    padding: 16,
  },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  heading: {
    color: theme.colors.text.primary,
    fontSize: 20,
    fontWeight: '800',
  },
  hint: { marginTop: 2, color: theme.colors.text.secondary, fontSize: 12 },
  actions: { flexDirection: 'row', gap: 8 },
  viewerRow: { flex: 1, minHeight: 300, flexDirection: 'row', gap: 12 },
  viewerColumn: { flexDirection: 'column' },
  viewerWrap: {
    flex: 1,
    minHeight: 300,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
  },
  viewer: { flex: 1, minHeight: 300 },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(250,247,241,.9)',
  },
  loadingText: {
    marginTop: 10,
    color: theme.colors.text.secondary,
    fontWeight: '700',
  },
  panel: {
    maxHeight: 240,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    backgroundColor: theme.colors.background.elevated,
  },
  panelWide: { width: 320, maxHeight: undefined },
  panelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border.subtle,
  },
  panelTitle: { color: theme.colors.text.primary, fontWeight: '800' },
  pinScroll: { flex: 1 },
  pinList: { padding: 10, gap: 8 },
  empty: { padding: 10, color: theme.colors.text.secondary, lineHeight: 20 },
  pinCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 10,
    borderRadius: 8,
    backgroundColor: theme.colors.background.paper,
  },
  dot: { width: 12, height: 12, borderRadius: 6 },
  pinText: { flex: 1 },
  pinTitle: { color: theme.colors.text.primary, fontWeight: '700' },
  pinMeta: {
    color: theme.colors.text.secondary,
    fontSize: 11,
    textTransform: 'capitalize',
  },
  link: { color: theme.colors.primary.main, fontWeight: '700' },
  delete: { color: theme.colors.error.dark, fontWeight: '700' },
  placeButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: theme.colors.primary.dark,
  },
  placeButtonActive: { backgroundColor: theme.colors.error.dark },
  placeText: { color: 'white', fontWeight: '800' },
  placeTextActive: { color: 'white' },
  secondaryButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border.strong,
    backgroundColor: theme.colors.background.paper,
  },
  secondaryText: { color: theme.colors.primary.dark, fontWeight: '700' },
  errorCard: {
    padding: 10,
    borderRadius: 8,
    marginBottom: 10,
    backgroundColor: 'rgba(200,85,61,.1)',
  },
  errorText: { color: theme.colors.error.dark },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(16,43,40,.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 620,
    maxHeight: '90%',
    padding: 20,
    borderRadius: 16,
    backgroundColor: theme.colors.background.paper,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: theme.colors.text.primary,
    marginBottom: 16,
  },
  label: {
    color: theme.colors.text.primary,
    fontWeight: '700',
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    minHeight: 46,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: theme.colors.border.strong,
    borderRadius: 8,
    backgroundColor: 'white',
    color: theme.colors.text.primary,
  },
  textarea: { minHeight: 100, paddingTop: 12, textAlignVertical: 'top' },
  categoryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  category: {
    paddingVertical: 8,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
  },
  categoryText: {
    color: theme.colors.text.slate,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  categoryTextSelected: { color: 'white' },
  noteRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  noteChip: {
    padding: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
  },
  noteChipSelected: {
    backgroundColor: 'rgba(63,127,104,.16)',
    borderColor: theme.colors.accent.main,
  },
  noteText: { color: theme.colors.text.slate, fontWeight: '600' },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 20,
  },
  saveButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: 8,
    backgroundColor: theme.colors.secondary.main,
  },
  saveText: { color: 'white', fontWeight: '800' },
});

export default ScanViewerScreen;

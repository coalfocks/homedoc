import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '@rneui/themed';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useAreas, useProperty } from '../hooks/useData';
import { useAuth } from '../contexts/AuthContext';
import {
  createScan,
  deleteScan,
  listScans,
  mapScanError,
  MAX_SCAN_BYTES,
  PropertyScan,
  validateGlb,
} from '../lib/scans';
import { createUuid } from '../utils/uuid';
import { showDialog } from '../utils/dialogs';
import {
  AddButton,
  EmptyStateCard,
  LoadingStateCard,
  PageHeader,
  Screen,
} from '../components/AppChrome';
import { theme } from '../utils/theme';

type Props = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'Scans'>;
  route: RouteProp<RootStackParamList, 'Scans'>;
};

const sizeLabel = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

const ScansScreen: React.FC<Props> = ({ navigation, route }) => {
  const { user } = useAuth();
  const { property } = useProperty(route.params.propertyId);
  const { areas } = useAreas(route.params.propertyId);
  const [filter, setFilter] = useState(route.params.areaId || 'all');
  const [scans, setScans] = useState<PropertyScan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [aborter, setAborter] = useState<AbortController | null>(null);

  const refresh = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setScans(await listScans(route.params.propertyId));
    } catch (requestError) {
      setError(mapScanError(requestError).message);
    } finally {
      setLoading(false);
    }
  }, [route.params.propertyId]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const visibleScans = scans.filter((scan) => {
    if (filter === 'all') return true;
    if (filter === 'property') return scan.area_id === null;
    return scan.area_id === filter;
  });

  const importScan = async () => {
    if (!user || progress !== null) return;
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['model/gltf-binary', 'application/octet-stream'],
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset.name.toLowerCase().endsWith('.glb')) {
        throw new Error('Choose a file ending in .glb.');
      }
      if (asset.size && asset.size > MAX_SCAN_BYTES) {
        throw new Error('GLB files must be 150 MiB or smaller.');
      }
      const response = await fetch(asset.uri);
      if (!response.ok)
        throw new Error('HomeDoc could not read the selected GLB file.');
      const file = await response.blob();
      const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      validateGlb(header, file.size);

      const controller = new AbortController();
      setAborter(controller);
      setProgress(0);
      const scanId = createUuid();
      const selectedAreaId =
        route.params.areaId ||
        (filter !== 'all' && filter !== 'property' ? filter : null);
      await createScan(
        {
          id: scanId,
          propertyId: route.params.propertyId,
          areaId: selectedAreaId,
          name: asset.name.replace(/\.glb$/i, '').trim() || '3D scan',
          sizeBytes: file.size,
          createdBy: user.id,
          file,
        },
        { signal: controller.signal, onProgress: setProgress },
      );
      await refresh();
    } catch (requestError) {
      const mapped = mapScanError(requestError);
      if (mapped.code !== 'cancelled') setError(mapped.message);
      if (mapped.code === 'limit') navigation.getParent()?.navigate('Pro');
    } finally {
      setAborter(null);
      setProgress(null);
    }
  };

  const confirmDelete = (scan: PropertyScan) => {
    showDialog(
      'Delete 3D scan',
      `Delete “${scan.name}” and all of its pins? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              setError(null);
              await deleteScan(scan);
              await refresh();
            } catch (requestError) {
              setError(mapScanError(requestError).message);
            }
          },
        },
      ],
    );
  };

  return (
    <Screen scroll contentContainerStyle={styles.content}>
      <PageHeader
        eyebrow="3D RECORDS"
        title="3D Scans"
        subtitle={`Import private GLB scans for ${property?.nickname || property?.name || 'this property'}, then mark repairs and systems in place.`}
      />

      <View style={styles.filters} accessibilityLabel="Filter scans by area">
        {[
          { id: 'all', label: 'All' },
          { id: 'property', label: 'Whole property' },
          ...areas.map((area) => ({ id: area.id, label: area.name })),
        ].map((option) => (
          <TouchableOpacity
            key={option.id}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === option.id }}
            style={[
              styles.filter,
              filter === option.id && styles.filterSelected,
            ]}
            onPress={() => setFilter(option.id)}
          >
            <Text
              style={[
                styles.filterText,
                filter === option.id && styles.filterTextSelected,
              ]}
            >
              {option.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <AddButton label="Import GLB scan" onPress={() => void importScan()} />
      {progress !== null ? (
        <View style={styles.uploadCard} accessibilityRole="progressbar">
          <View style={styles.uploadTop}>
            <Text style={styles.uploadTitle}>
              Uploading scan… {Math.round(progress * 100)}%
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Cancel scan upload"
              onPress={() => aborter?.abort()}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${progress * 100}%` }]} />
          </View>
        </View>
      ) : null}
      {error ? (
        <View style={styles.errorCard}>
          <Text accessibilityRole="alert" style={styles.errorText}>
            {error}
          </Text>
        </View>
      ) : null}

      {loading ? (
        <LoadingStateCard title="Loading 3D scans…" />
      ) : visibleScans.length === 0 ? (
        <EmptyStateCard
          icon="area"
          title="No 3D scans here"
          description="Export a GLB from Polycam, Scaniverse, Luma, or another scanner and import it here."
          actionLabel="Import a GLB"
          onActionPress={() => void importScan()}
        />
      ) : (
        <View style={styles.list}>
          {visibleScans.map((scan) => {
            const area = areas.find((item) => item.id === scan.area_id);
            return (
              <View key={scan.id} style={styles.card}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${scan.name}`}
                  style={styles.cardBody}
                  onPress={() => navigation.navigate('ScanViewer', { scan })}
                >
                  <Text style={styles.cardTitle}>{scan.name}</Text>
                  <Text style={styles.cardMeta}>
                    {area?.name || 'Whole property'} •{' '}
                    {sizeLabel(scan.size_bytes)}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${scan.name}`}
                  onPress={() => confirmDelete(scan)}
                  style={styles.deleteButton}
                >
                  <Text style={styles.deleteText}>Delete</Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      )}
      {loading && scans.length ? (
        <ActivityIndicator color={theme.colors.primary.main} />
      ) : null}
    </Screen>
  );
};

const styles = StyleSheet.create({
  content: { paddingBottom: 120 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  filter: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    backgroundColor: theme.colors.background.elevated,
  },
  filterSelected: {
    backgroundColor: theme.colors.primary.dark,
    borderColor: theme.colors.primary.dark,
  },
  filterText: { color: theme.colors.text.slate, fontWeight: '700' },
  filterTextSelected: { color: theme.colors.primary.contrast },
  uploadCard: {
    padding: 16,
    borderRadius: 12,
    backgroundColor: theme.colors.background.elevated,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    marginBottom: 16,
  },
  uploadTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 10,
  },
  uploadTitle: { color: theme.colors.text.primary, fontWeight: '700' },
  cancelText: { color: theme.colors.error.dark, fontWeight: '800' },
  track: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: theme.colors.neutral[200],
  },
  fill: { height: 8, backgroundColor: theme.colors.accent.main },
  errorCard: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: 'rgba(200,85,61,.1)',
    marginBottom: 16,
  },
  errorText: { color: theme.colors.error.dark },
  list: { gap: 12 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    borderRadius: 12,
    backgroundColor: theme.colors.background.elevated,
  },
  cardBody: { flex: 1, minHeight: 76, justifyContent: 'center', padding: 16 },
  cardTitle: {
    color: theme.colors.text.primary,
    fontSize: 17,
    fontWeight: '800',
  },
  cardMeta: { marginTop: 4, color: theme.colors.text.secondary },
  deleteButton: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  deleteText: { color: theme.colors.error.dark, fontWeight: '700' },
});

export default ScansScreen;

import React, { useMemo, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '@rneui/themed';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  useAreas,
  useAssignedContractorAreas,
  useProperty,
} from '../hooks/useData';
import { useAuth } from '../contexts/AuthContext';
import { useBilling } from '../hooks/useBilling';
import { supabase } from '../lib/supabase';
import {
  AddButton,
  EmptyStateCard,
  MetricPill,
  PageHeader,
  Screen,
  SectionTitle,
  SortControl,
} from '../components/AppChrome';
import { InspectableImage } from '../components/InspectableImage';
import { SignedImage } from '../components/SignedImage';
import { theme } from '../utils/theme';
import { formatAddressBlock } from '../utils/address';
import { SortOrder, sortRecords } from '../utils/sortRecords';
import { showDialog } from '../utils/dialogs';
import { scansEnabled } from '../config/scans';

type PropertyScreenProps = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'Property'>;
  route: RouteProp<RootStackParamList, 'Property'>;
};

const PropertyScreen: React.FC<PropertyScreenProps> = ({
  navigation,
  route,
}) => {
  const { property, loading, error } = useProperty(route.params.propertyId);
  const { user } = useAuth();
  const { areas } = useAreas(route.params.propertyId);
  const { assignments } = useAssignedContractorAreas(user?.id);
  const { isPro } = useBilling();
  const [sortOrder, setSortOrder] = useState<SortOrder>('alphabetical');
  const sortedAreas = useMemo(
    () => sortRecords(areas, sortOrder, (area) => area.name),
    [areas, sortOrder],
  );
  const contractorOnlyForProperty = assignments.some(
    (assignment) =>
      assignment.areas?.property_id === route.params.propertyId &&
      property?.user_id !== user?.id,
  );

  if (loading) {
    return (
      <Screen>
        <PageHeader
          eyebrow="PROPERTY FILE"
          title="Loading property"
          subtitle="Pulling rooms, notes, and photos together."
        />
      </Screen>
    );
  }

  if (error || !property) {
    return (
      <Screen>
        <EmptyStateCard
          icon="home"
          title="Property not available"
          description={error || 'This property could not be found.'}
        />
      </Screen>
    );
  }

  const confirmDeleteProperty = () => {
    showDialog(
      'Delete property',
      `Delete "${property.name}" and everything attached to it? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const { error: deleteError } = await supabase
              .from('properties')
              .delete()
              .eq('id', property.id);

            if (!deleteError) {
              navigation.popToTop();
            }
          },
        },
      ],
    );
  };

  const heroTitle = property.nickname || property.name;
  const subtitle = formatAddressBlock(
    property,
    'Address not added yet. Add it when the details matter.',
  );

  return (
    <Screen scroll contentContainerStyle={styles.content}>
      <PageHeader
        eyebrow="PROPERTY FILE"
        title={heroTitle}
        subtitle={subtitle}
        actionLabel="Edit"
        onActionPress={() =>
          navigation.navigate('EditProperty', { propertyId: property.id })
        }
      />

      {property.image_url ? (
        <InspectableImage
          imagePath={property.image_url}
          style={styles.heroImage}
          resizeMode="cover"
          fileName={`homedoc-property-${property.id}.jpg`}
        />
      ) : (
        <View style={styles.heroFallback}>
          <Text style={styles.heroFallbackText}>
            {heroTitle.slice(0, 1).toUpperCase()}
          </Text>
        </View>
      )}

      <View style={styles.metricRow}>
        <MetricPill label="Areas" value={areas.length.toString()} />
      </View>

      <View style={styles.actionStrip}>
        <TouchableOpacity
          style={styles.actionButton}
          onPress={() =>
            navigation.navigate('TransferProperty', {
              propertyId: property.id,
              mode: 'share',
            })
          }
        >
          <Text style={styles.actionButtonText}>Share</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.actionButton}
          onPress={() =>
            navigation.navigate('TransferProperty', {
              propertyId: property.id,
              mode: 'transfer',
            })
          }
        >
          <Text style={styles.actionButtonText}>Transfer</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.deleteButton}
          onPress={confirmDeleteProperty}
        >
          <Text style={styles.deleteButtonText}>Delete</Text>
        </TouchableOpacity>
      </View>

      {!isPro ? (
        <TouchableOpacity
          style={styles.handoffCard}
          onPress={() => navigation.getParent()?.navigate('Pro')}
          activeOpacity={0.86}
        >
          <View style={styles.handoffBadge}>
            <Text style={styles.handoffBadgeText}>PRO</Text>
          </View>
          <Text style={styles.handoffTitle}>More homes and AI with Pro</Text>
          <Text style={styles.handoffBody}>
            Sharing and home transfer are included free. Pro adds extra
            properties and more AI requests for planning maintenance.
          </Text>
          <Text style={styles.handoffAction}>See Pro</Text>
        </TouchableOpacity>
      ) : null}

      {scansEnabled && !contractorOnlyForProperty ? (
        <View style={styles.scansCard}>
          <View style={styles.scansCopy}>
            <Text style={styles.scansTitle}>3D Scans</Text>
            <Text style={styles.scansBody}>
              Import a private GLB model and pin repairs, utilities, and notes
              to exact surfaces.
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open 3D scans for this property"
            style={styles.scansButton}
            onPress={() =>
              navigation.navigate('Scans', { propertyId: property.id })
            }
          >
            <Text style={styles.scansButtonText}>Open scans</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <SectionTitle
        title="Areas"
        subtitle="Rooms, systems, and spaces that need their own record."
      />

      <AddButton
        label="Add area"
        onPress={() =>
          navigation.navigate('CreateArea', { propertyId: property.id })
        }
      />

      {areas.length === 0 ? (
        <EmptyStateCard
          icon="area"
          title="No areas yet"
          description="Add the key spaces first: kitchen, utility room, bathrooms, garage, attic, whatever will matter later."
          actionLabel="Add the first area"
          onActionPress={() =>
            navigation.navigate('CreateArea', { propertyId: property.id })
          }
        />
      ) : (
        <View style={styles.list}>
          <SortControl
            value={sortOrder}
            onChange={setSortOrder}
            options={[
              { label: 'A-Z', value: 'alphabetical' },
              { label: 'Newest', value: 'newest' },
              { label: 'Oldest', value: 'oldest' },
            ]}
          />
          {sortedAreas.map((item: any) => (
            <TouchableOpacity
              key={item.id}
              onPress={() => navigation.navigate('Area', { areaId: item.id })}
              style={styles.card}
            >
              {item.image_url ? (
                <SignedImage
                  imagePath={item.image_url}
                  style={styles.areaImage}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.areaFallback}>
                  <Text style={styles.areaFallbackText}>
                    {item.name?.slice(0, 1)?.toUpperCase() || 'A'}
                  </Text>
                </View>
              )}
              <View style={styles.cardBody}>
                <View style={styles.cardTop}>
                  <Text style={styles.cardTitle}>{item.name}</Text>
                  <TouchableOpacity
                    onPress={() =>
                      navigation.navigate('EditArea', { areaId: item.id })
                    }
                  >
                    <Text style={styles.cardAction}>Edit</Text>
                  </TouchableOpacity>
                </View>
                {item.description ? (
                  <Text style={styles.cardDescription} numberOfLines={2}>
                    {item.description}
                  </Text>
                ) : (
                  <Text style={styles.cardDescriptionMuted}>
                    Add a short note about what belongs here.
                  </Text>
                )}
              </View>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </Screen>
  );
};

const styles = StyleSheet.create({
  content: {
    paddingBottom: 140,
  },
  heroImage: {
    width: '100%',
    height: 190,
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.background.dark,
    marginBottom: theme.spacing.lg,
  },
  heroFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 190,
    borderRadius: theme.borderRadius.md,
    backgroundColor: 'rgba(63, 127, 104, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(63, 127, 104, 0.20)',
    marginBottom: theme.spacing.md,
  },
  heroFallbackText: {
    color: theme.colors.accent.dark,
    fontSize: 48,
    fontWeight: '800',
  },
  metricRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  actionStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.lg,
  },
  handoffCard: {
    padding: theme.spacing.lg,
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.primary.dark,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    marginBottom: theme.spacing.xl,
    ...theme.shadows.md,
  },
  handoffBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: theme.borderRadius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    marginBottom: theme.spacing.sm,
  },
  handoffBadgeText: {
    color: theme.colors.primary.contrast,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0,
  },
  handoffTitle: {
    color: theme.colors.primary.contrast,
    fontSize: theme.typography.h4.fontSize,
    fontWeight: '800',
    marginBottom: theme.spacing.xs,
  },
  handoffBody: {
    color: 'rgba(255,255,255,0.82)',
    lineHeight: theme.typography.body2.lineHeight,
    marginBottom: theme.spacing.sm,
  },
  handoffAction: {
    color: theme.colors.secondary.light,
    fontWeight: '800',
  },
  scansCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
    borderRadius: theme.borderRadius.md,
    backgroundColor: 'rgba(63, 127, 104, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(63, 127, 104, 0.22)',
    marginBottom: theme.spacing.xl,
  },
  scansCopy: { flex: 1, minWidth: 220 },
  scansTitle: {
    color: theme.colors.primary.dark,
    fontSize: theme.typography.h4.fontSize,
    fontWeight: '800',
  },
  scansBody: {
    marginTop: 4,
    color: theme.colors.text.slate,
    lineHeight: theme.typography.body2.lineHeight,
  },
  scansButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.borderRadius.sm,
    backgroundColor: theme.colors.primary.dark,
  },
  scansButtonText: { color: theme.colors.primary.contrast, fontWeight: '800' },
  actionButton: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 12,
    borderRadius: theme.borderRadius.sm,
    backgroundColor: 'rgba(23, 59, 53, 0.08)',
  },
  actionButtonText: {
    color: theme.colors.primary.dark,
    fontWeight: '700',
  },
  deleteButton: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 12,
    borderRadius: theme.borderRadius.sm,
    backgroundColor: 'rgba(200, 85, 61, 0.10)',
  },
  deleteButtonText: {
    color: theme.colors.error.dark,
    fontWeight: '700',
  },
  list: {
    gap: theme.spacing.md,
  },
  card: {
    flexDirection: 'row',
    overflow: 'hidden',
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.background.elevated,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    ...theme.shadows.sm,
  },
  areaImage: {
    width: 112,
    height: 112,
  },
  areaFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 112,
    height: 112,
    backgroundColor: 'rgba(63, 127, 104, 0.14)',
  },
  areaFallbackText: {
    color: theme.colors.accent.dark,
    fontSize: 32,
    fontWeight: '800',
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
    padding: theme.spacing.md,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.xs,
  },
  cardTitle: {
    color: theme.colors.text.primary,
    fontSize: theme.typography.h4.fontSize,
    fontWeight: '700',
  },
  cardAction: {
    color: theme.colors.primary.main,
    fontWeight: '700',
  },
  cardDescription: {
    color: theme.colors.text.slate,
    lineHeight: theme.typography.body2.lineHeight,
  },
  cardDescriptionMuted: {
    color: theme.colors.text.secondary,
    lineHeight: theme.typography.body2.lineHeight,
  },
});

export default PropertyScreen;

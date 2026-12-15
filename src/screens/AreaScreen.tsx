import React, { useMemo, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '@rneui/themed';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp } from '@react-navigation/native';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  useArea,
  useContractorAreaAccess,
  useNotes,
  useTodos,
} from '../hooks/useData';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  AddButton,
  EmptyStateCard,
  MetricPill,
  PageHeader,
  PriorityBadge,
  Screen,
  SectionTitle,
  SortControl,
} from '../components/AppChrome';
import { InspectableImage } from '../components/InspectableImage';
import { theme } from '../utils/theme';
import { SortOrder, sortRecords } from '../utils/sortRecords';
import { showDialog } from '../utils/dialogs';
import { formatReminder } from '../utils/reminders';
import { scansEnabled } from '../config/scans';

type AreaScreenProps = {
  navigation: NativeStackNavigationProp<RootStackParamList, 'Area'>;
  route: RouteProp<RootStackParamList, 'Area'>;
};

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

const AreaScreen: React.FC<AreaScreenProps> = ({ navigation, route }) => {
  const { user } = useAuth();
  const { area, loading, error } = useArea(route.params.areaId);
  const { notes, refetch: refetchNotes } = useNotes(route.params.areaId);
  const { todos } = useTodos(route.params.areaId);
  const { access: contractorAccess } = useContractorAreaAccess(
    route.params.areaId,
    user?.id,
  );
  const [noteSortOrder, setNoteSortOrder] = useState<SortOrder>('alphabetical');
  const sortedNotes = useMemo(
    () => sortRecords(notes, noteSortOrder, (note) => note.title),
    [notes, noteSortOrder],
  );

  if (loading) {
    return (
      <Screen>
        <PageHeader
          eyebrow="AREA FILE"
          title="Loading area"
          subtitle="Pulling note history and attached images."
        />
      </Screen>
    );
  }

  if (error || !area) {
    return (
      <Screen>
        <EmptyStateCard
          icon="area"
          title="Area not available"
          description={error || 'This area could not be found.'}
        />
      </Screen>
    );
  }

  const currentContractorAccess = contractorAccess.find(
    (item) => item.contractor_user_id === user?.id,
  );
  const canManageArea = !currentContractorAccess;

  const confirmDeleteArea = () => {
    showDialog(
      'Delete area',
      `Delete "${area.name}" and every note inside it? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const { error: deleteError } = await supabase
              .from('areas')
              .delete()
              .eq('id', area.id);

            if (!deleteError) {
              navigation.popToTop();
            }
          },
        },
      ],
    );
  };

  return (
    <Screen scroll contentContainerStyle={styles.content}>
      <PageHeader
        eyebrow="AREA FILE"
        title={area.name}
        subtitle={
          area.description ||
          'Keep notes, photos, todos, and maintenance history for this space.'
        }
        actionLabel={canManageArea ? 'Edit' : undefined}
        onActionPress={
          canManageArea
            ? () => navigation.navigate('EditArea', { areaId: area.id })
            : undefined
        }
      />

      {area.image_url ? (
        <InspectableImage
          imagePath={area.image_url}
          style={styles.heroImage}
          resizeMode="cover"
          fileName={`homedoc-area-${area.id}.jpg`}
        />
      ) : (
        <View style={styles.heroFallback}>
          <Text style={styles.heroFallbackText}>
            {area.name.slice(0, 1).toUpperCase()}
          </Text>
        </View>
      )}

      <View style={styles.metricRow}>
        <MetricPill label="Notes" value={notes.length.toString()} />
        <MetricPill
          label="Todos"
          value={`${todos.filter((t) => t.status !== 'done').length}/${todos.length}`}
        />
      </View>

      {currentContractorAccess ? (
        <View style={styles.contractorModeCard}>
          <Text style={styles.contractorModeTitle}>Contractor workspace</Text>
          <Text style={styles.contractorModeBody}>
            You can add work notes for this area. Ownership and delete controls
            stay with the property owner.
          </Text>
          <View style={styles.contractorMetaRow}>
            <Text style={styles.contractorMetaText}>
              {currentContractorAccess.company_name ||
                currentContractorAccess.contractor_name ||
                currentContractorAccess.contractor_email}
            </Text>
            {currentContractorAccess.verification_status === 'verified' ? (
              <Text style={styles.verifiedPill}>Verified</Text>
            ) : null}
          </View>
        </View>
      ) : null}

      {canManageArea ? (
        <>
          <View style={styles.ownerActionRow}>
            <TouchableOpacity
              style={styles.contractorButton}
              onPress={() =>
                navigation.navigate('InviteContractor', { areaId: area.id })
              }
            >
              <Text style={styles.contractorButtonText}>
                Add contractor update access
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.deleteButton}
              onPress={confirmDeleteArea}
            >
              <Text style={styles.deleteButtonText}>Delete area</Text>
            </TouchableOpacity>
          </View>

          {contractorAccess.length > 0 ? (
            <View style={styles.accessList}>
              <Text style={styles.accessListTitle}>Contractor access</Text>
              {contractorAccess.map((item) => (
                <View key={item.id} style={styles.accessRow}>
                  <View style={styles.accessTextWrap}>
                    <Text style={styles.accessName}>
                      {item.contractor_name || item.contractor_email}
                    </Text>
                    <Text style={styles.accessMeta}>
                      {[item.company_name, item.trade]
                        .filter(Boolean)
                        .join(' • ') || item.contractor_email}
                    </Text>
                  </View>
                  {item.verification_status === 'verified' ? (
                    <Text style={styles.verifiedPill}>Verified</Text>
                  ) : (
                    <Text style={styles.pendingPill}>Unverified</Text>
                  )}
                </View>
              ))}
            </View>
          ) : null}
        </>
      ) : null}

      {canManageArea ? (
        <>
          {scansEnabled ? (
            <View style={styles.scansCard}>
              <View style={styles.scansCopy}>
                <Text style={styles.scansTitle}>3D Scans</Text>
                <Text style={styles.scansBody}>
                  View this area’s 3D models or import a GLB with the area
                  selected automatically.
                </Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Open 3D scans for ${area.name}`}
                style={styles.scansButton}
                onPress={() =>
                  navigation.navigate('Scans', {
                    propertyId: area.property_id,
                    areaId: area.id,
                  })
                }
              >
                <Text style={styles.scansButtonText}>Open scans</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {/* ── Todos section ── */}
          <SectionTitle
            title="Todos in this area"
            subtitle="Tasks, repairs, and improvements tracked here."
          />

          <AddButton
            label="Add todo"
            onPress={() =>
              navigation.navigate('CreateTodo', { areaId: area.id })
            }
          />

          {todos.filter((t) => t.status !== 'done').length === 0 ? (
            <EmptyStateCard
              icon="todo"
              title="No pending todos"
              description="Everything's done. Add a new task when something needs attention."
              actionLabel="Add todo"
              onActionPress={() =>
                navigation.navigate('CreateTodo', { areaId: area.id })
              }
            />
          ) : (
            <View style={styles.list}>
              {todos
                .filter((t) => t.status !== 'done')
                .slice(0, 3)
                .map((todo) => (
                  <TouchableOpacity
                    key={todo.id}
                    onPress={() =>
                      navigation.navigate('Todo', { todoId: todo.id })
                    }
                    style={styles.todoCard}
                  >
                    <View style={styles.todoCardTop}>
                      <Text style={styles.todoCardTitle} numberOfLines={1}>
                        {todo.title}
                      </Text>
                      <PriorityBadge priority={todo.priority} />
                    </View>
                    {todo.description ? (
                      <Text style={styles.todoCardDesc} numberOfLines={2}>
                        {todo.description}
                      </Text>
                    ) : null}
                    {todo.reminder_at ? (
                      <Text style={styles.reminderMeta}>
                        Due date: {formatReminder(todo.reminder_at)}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                ))}
            </View>
          )}
          <TouchableOpacity
            accessibilityRole="button"
            style={{ minHeight: 44, justifyContent: 'center' }}
            onPress={() =>
              navigation.navigate('AreaTodos', { areaId: area.id })
            }
          >
            <Text style={styles.viewAllLink}>View all todos & archive →</Text>
          </TouchableOpacity>
        </>
      ) : null}

      <SectionTitle
        title="Notes in this area"
        subtitle="Keep receipts, measurements, to-dos, and maintenance history in one place."
      />

      <AddButton
        label={currentContractorAccess ? 'Add work note' : 'Add note'}
        onPress={() => navigation.navigate('CreateNote', { areaId: area.id })}
      />

      {notes.length === 0 ? (
        <EmptyStateCard
          icon="note"
          title="No notes yet"
          description="Start with the next thing you will want to look up later: paint color, filter size, warranty, or a repair note."
          actionLabel="Create first note"
          onActionPress={() =>
            navigation.navigate('CreateNote', { areaId: area.id })
          }
        />
      ) : (
        <View style={styles.list}>
          <SortControl
            value={noteSortOrder}
            onChange={setNoteSortOrder}
            options={[
              { label: 'A-Z', value: 'alphabetical' },
              { label: 'Newest', value: 'newest' },
              { label: 'Oldest', value: 'oldest' },
            ]}
          />
          {sortedNotes.map((item: any) => (
            <TouchableOpacity
              key={item.id}
              onPress={() => navigation.navigate('Note', { noteId: item.id })}
              style={styles.card}
            >
              <View style={styles.cardTop}>
                <View style={styles.cardTitleWrap}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  {item.note_source === 'contractor' ? (
                    <Text style={styles.contractorNoteMeta}>
                      Contractor update
                      {item.contractor_name ? ` • ${item.contractor_name}` : ''}
                      {item.contractor_company
                        ? ` • ${item.contractor_company}`
                        : ''}
                    </Text>
                  ) : null}
                </View>
                {canManageArea || item.contractor_user_id === user?.id ? (
                  <TouchableOpacity
                    onPress={() =>
                      navigation.navigate('EditNote', { noteId: item.id })
                    }
                  >
                    <Text style={styles.cardAction}>Edit</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <Text style={styles.cardContent} numberOfLines={3}>
                {item.content}
              </Text>
              {item.reminder_at ? (
                <Text style={styles.reminderMeta}>
                  Due date: {formatReminder(item.reminder_at)}
                </Text>
              ) : null}
              <Text style={styles.cardDate}>{formatDate(item.created_at)}</Text>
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
    marginBottom: theme.spacing.md,
  },
  heroFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 190,
    borderRadius: theme.borderRadius.md,
    backgroundColor: 'rgba(63, 127, 104, 0.14)',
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
  ownerActionRow: {
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.xl,
  },
  contractorButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 12,
    borderRadius: theme.borderRadius.sm,
    backgroundColor: 'rgba(23, 59, 53, 0.08)',
  },
  contractorButtonText: {
    color: theme.colors.primary.dark,
    fontWeight: '800',
  },
  deleteButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 12,
    borderRadius: theme.borderRadius.sm,
    backgroundColor: 'rgba(200, 85, 61, 0.10)',
  },
  deleteButtonText: {
    color: theme.colors.error.dark,
    fontWeight: '700',
  },
  contractorModeCard: {
    padding: theme.spacing.lg,
    borderRadius: theme.borderRadius.md,
    backgroundColor: 'rgba(23, 59, 53, 0.07)',
    borderWidth: 1,
    borderColor: 'rgba(23, 59, 53, 0.14)',
    marginBottom: theme.spacing.lg,
  },
  contractorModeTitle: {
    color: theme.colors.primary.dark,
    fontSize: theme.typography.h4.fontSize,
    fontWeight: '800',
    marginBottom: theme.spacing.xs,
  },
  contractorModeBody: {
    color: theme.colors.text.slate,
    lineHeight: theme.typography.body2.lineHeight,
    marginBottom: theme.spacing.sm,
  },
  contractorMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  contractorMetaText: {
    color: theme.colors.text.primary,
    fontWeight: '700',
  },
  accessList: {
    padding: theme.spacing.md,
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.background.elevated,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    marginBottom: theme.spacing.xl,
  },
  accessListTitle: {
    color: theme.colors.text.primary,
    fontWeight: '800',
    marginBottom: theme.spacing.sm,
  },
  accessRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border.subtle,
  },
  accessTextWrap: {
    flex: 1,
  },
  accessName: {
    color: theme.colors.text.primary,
    fontWeight: '700',
  },
  accessMeta: {
    marginTop: 2,
    color: theme.colors.text.secondary,
    fontSize: theme.typography.caption.fontSize,
  },
  verifiedPill: {
    overflow: 'hidden',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: theme.borderRadius.pill,
    backgroundColor: 'rgba(47, 133, 90, 0.12)',
    color: theme.colors.success.dark,
    fontSize: 11,
    fontWeight: '800',
  },
  pendingPill: {
    overflow: 'hidden',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: theme.borderRadius.pill,
    backgroundColor: 'rgba(217, 164, 65, 0.14)',
    color: theme.colors.warning.dark,
    fontSize: 11,
    fontWeight: '800',
  },
  list: {
    gap: theme.spacing.md,
  },
  card: {
    padding: theme.spacing.md,
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.background.elevated,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    ...theme.shadows.sm,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.sm,
  },
  cardTitleWrap: {
    flex: 1,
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
  contractorNoteMeta: {
    marginTop: 3,
    color: theme.colors.accent.dark,
    fontSize: theme.typography.caption.fontSize,
    fontWeight: '800',
  },
  cardContent: {
    color: theme.colors.text.slate,
    lineHeight: theme.typography.body1.lineHeight,
  },
  cardDate: {
    marginTop: theme.spacing.sm,
    color: theme.colors.text.secondary,
    fontSize: theme.typography.caption.fontSize,
  },
  reminderMeta: {
    marginTop: theme.spacing.xs,
    color: theme.colors.primary.dark,
    fontSize: theme.typography.caption.fontSize,
    fontWeight: '800',
  },
  todoCard: {
    padding: theme.spacing.md,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.background.elevated,
    borderWidth: 1,
    borderColor: theme.colors.border.subtle,
    ...theme.shadows.sm,
  },
  todoCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: 4,
  },
  todoCardTitle: {
    flex: 1,
    color: theme.colors.text.primary,
    fontSize: theme.typography.body1.fontSize,
    fontWeight: '700',
  },
  todoCardDesc: {
    color: theme.colors.text.slate,
    fontSize: theme.typography.body2.fontSize,
    lineHeight: theme.typography.body2.lineHeight,
  },
  viewAllLink: {
    color: theme.colors.primary.main,
    fontWeight: '700',
    marginTop: theme.spacing.sm,
    textAlign: 'center',
  },
  scansCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.xl,
    borderRadius: theme.borderRadius.md,
    backgroundColor: 'rgba(63, 127, 104, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(63, 127, 104, 0.22)',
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
});

export default AreaScreen;

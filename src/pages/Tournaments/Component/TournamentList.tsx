import LoginForm from "@/components/common/Login";
import {
    CountryFlag,
    MobileFilterDrawer,
    MobileFilterTrigger,
    MobilePageHeader,
    ResponsiveOverlay,
    ResponsiveTabs,
} from "@/components/responsive";
import {useAuthContext} from "@/context/AuthContext";
import type {FinalCriterion, FirestoreUser, PaymentMethod, Registration, Tournament, TournamentEvent} from "@/schema"; // 就是你那个 TournamentSchema infer出来的type
import {countries} from "@/schema/Country";
import {
    deleteTournamentById,
    fetchTournamentEvents,
    fetchTournamentsByType,
    saveTournamentEvents,
    updateTeamNamesForTournament,
    updateTournament,
    updateTournamentStatus,
} from "@/services/firebase/tournamentsService";
import {
    Button,
    Cascader,
    DatePicker,
    Descriptions,
    Drawer,
    Dropdown,
    Form,
    Image,
    Input,
    InputNumber,
    Message,
    Modal,
    Popconfirm,
    Popover,
    Select,
    Spin,
    Switch,
    Table,
    type TableColumnProps,
    Tabs,
    Tag,
    Tooltip,
    Upload,
} from "@arco-design/web-react";
import {
    IconCalendar,
    IconCopy,
    IconDelete,
    IconEdit,
    IconExclamationCircle,
    IconEye,
    IconPlayArrow,
    IconPlus,
    IconSearch,
    IconUser,
} from "@arco-design/web-react/icon";
import dayjs from "dayjs";
import {Timestamp} from "firebase/firestore";
import {type ReactNode, useEffect, useRef, useState} from "react";

import {DEFAULT_AGE_BRACKET, DEFAULT_EVENTS} from "@/constants/tournamentDefaults";
import {useSmartDateHandlers} from "@/hooks/DateHandler/useSmartDateHandlers";
import {getTournamentFeeValidationError} from "@/schema";
import type {UserRegistrationRecord} from "@/schema/UserSchema";
import {fetchRegistrationsForUser} from "@/services/firebase/registerService";
import {deleteFile, uploadFile} from "@/services/firebase/storageService";
import {useDeviceBreakpoint} from "@/utils/DeviceInspector";
import {DeviceBreakpoint} from "@/utils/DeviceInspector/deviceStore";
import Title from "@arco-design/web-react/es/Typography/title";
import type {UploadItem} from "@arco-design/web-react/es/Upload";
import MDEditor from "@uiw/react-md-editor";
import {useNavigate} from "react-router-dom";
import useMount from "react-use/lib/useMount";
import remarkBreaks from "remark-breaks";
import EventFields from "./EventField";
import LocationPicker, {isValidCountryPath} from "./LocationPicker";
import {useAgeBracketEditor} from "./useAgeBracketEditor";

type DraftTournamentEvent = Partial<TournamentEvent> & {__prevType?: string};

type TournamentFormData = Tournament & {
    date_range: [Timestamp | Date, Timestamp | Date];
    registration_date_range: [Timestamp | Date, Timestamp | Date];
    events: DraftTournamentEvent[];
};

const cloneAgeBrackets = (brackets: TournamentEvent["age_brackets"] = DEFAULT_AGE_BRACKET): TournamentEvent["age_brackets"] =>
    brackets.map((bracket) => ({
        ...bracket,
        number_of_participants: bracket.number_of_participants ?? 0,
        final_criteria: bracket.final_criteria?.map((criterion) => ({...criterion})),
    }));

const normalizeEventGender = (value: unknown): TournamentEvent["gender"] => {
    if (value === "Male" || value === "Female") {
        return value;
    }
    return "Mixed";
};

const normalizeEventType = (value: TournamentEvent["type"]): TournamentEvent["type"] => {
    if (value === "Stack Up Champion") {
        return "StackOut Champion";
    }
    return value;
};

const cloneEvent = (event: TournamentEvent): TournamentEvent => ({
    ...event,
    type: normalizeEventType(event.type),
    gender: normalizeEventGender(event.gender),
    age_brackets: cloneAgeBrackets(event.age_brackets),
});

const EVENT_TYPE_OPTIONS = new Set<TournamentEvent["type"]>([
    "Individual",
    "Open Age Individual",
    "Double",
    "Team Relay",
    "Parent & Child",
    "Special Need",
    "StackOut Champion",
    "Blindfolded Cycle",
]);

const isTournamentEventType = (value: unknown): value is TournamentEvent["type"] =>
    typeof value === "string" && EVENT_TYPE_OPTIONS.has(value as TournamentEvent["type"]);

const EVENT_CODE_OPTIONS = ["3-3-3", "3-6-3", "Cycle"] as const;
type EventCode = (typeof EVENT_CODE_OPTIONS)[number];

const isEventCode = (value: unknown): value is EventCode =>
    typeof value === "string" && (EVENT_CODE_OPTIONS as readonly string[]).includes(value);

const normalizeDraftEventCodes = (codes: DraftTournamentEvent["codes"]): EventCode[] => {
    if (Array.isArray(codes)) {
        return codes.filter(isEventCode);
    }
    if (typeof codes === "string" && isEventCode(codes)) {
        return [codes];
    }
    return [];
};

// Temporary type for UI tracking with unique ID
type AgeBracketWithId = TournamentEvent["age_brackets"][number] & {_id?: string};
type FinalCriterionWithId = FinalCriterion & {_tempId?: string};

const hasRegistered = (user: FirestoreUser, tournamentId: string): boolean =>
    (user.registration_records ?? []).some((record) => record.tournament_id === tournamentId);

export default function TournamentList() {
    // Ref and state for scroll position preservation
    const editModalContentRef = useRef<HTMLDivElement | null>(null);
    const scrollPositionRef = useRef<number>(0);
    const {TabPane} = Tabs;

    const {user} = useAuthContext();
    const [form] = Form.useForm();
    const navigate = useNavigate();

    const deviceBreakpoint = useDeviceBreakpoint();
    const isSmallScreen = deviceBreakpoint <= DeviceBreakpoint.sm;

    const {handleTournamentDateChange, handleRangeChangeSmart} = useSmartDateHandlers(form);

    const {RangePicker} = DatePicker;

    const {
        ageBracketModalVisible,
        ageBrackets,
        setAgeBrackets,
        handleEditAgeBrackets,
        handleSaveAgeBrackets,
        makeHandleDeleteBracket,
        setAgeBracketModalVisible,
    } = useAgeBracketEditor(form);

    // Helper function to get predefined final criteria based on event type
    const getPredefinedFinalCriteria = (eventType: string) => {
        switch (eventType) {
            case "double":
            case "parent & child":
                return [{classification: "intermediate" as const, number: 5}];
            case "team relay":
                return [{classification: "intermediate" as const, number: 4}];
            default:
                return [{classification: "intermediate" as const, number: 10}];
        }
    };
    const [selectedTournament, setSelectedTournament] = useState<Tournament | null>(null);

    const [currentTournaments, setCurrentTournaments] = useState<Tournament[]>([]);
    const [historyTournaments, setHistoryTournaments] = useState<Tournament[]>([]);
    const [activeTab, setActiveTab] = useState("current");

    const [editModalVisible, setEditModalVisible] = useState(false);
    const [loginModalVisible, setLoginModalVisible] = useState(false);
    const [viewModalVisible, setViewModalVisible] = useState(false);
    const [descriptionModalVisible, setDescriptionModalVisible] = useState(false);

    const [loading, setLoading] = useState(true);
    const [registrationsByTournament, setRegistrationsByTournament] = useState<Record<string, Registration>>({});
    const [registrationLookupState, setRegistrationLookupState] = useState<"idle" | "loading" | "ready" | "error">("idle");
    const mountedRef = useRef(false);

    const [agendaUploadList, setAgendaUploadList] = useState<UploadItem[]>([]);
    const [logoUploadList, setLogoUploadList] = useState<UploadItem[]>([]);
    const [selectedTournamentEvents, setSelectedTournamentEvents] = useState<TournamentEvent[]>([]);
    const [eventsLoading, setEventsLoading] = useState(false);

    // Search and filter states
    const [searchTerm, setSearchTerm] = useState("");
    const [dateFilter, setDateFilter] = useState<[dayjs.Dayjs, dayjs.Dayjs] | undefined>(undefined);
    const [mobileDateFilterVisible, setMobileDateFilterVisible] = useState(false);
    const mobileDateFilterTriggerRef = useRef<HTMLButtonElement>(null);
    const [dateFilterDraft, setDateFilterDraft] = useState<[dayjs.Dayjs, dayjs.Dayjs] | undefined>(undefined);
    const isAdmin = user?.roles?.edit_tournament || user?.roles?.modify_admin;

    const getUserRegistration = (user: FirestoreUser, tournamentId: string): UserRegistrationRecord | undefined => {
        return user.registration_records?.find((record) => record.tournament_id === tournamentId);
    };

    const getParticipantCount = (tournament: Tournament): number | undefined =>
        (tournament as {participants?: number}).participants;

    const isTournamentFull = (tournament: Tournament): boolean => {
        const maxParticipants = tournament.max_participants;
        const participantCount = getParticipantCount(tournament);
        return (
            typeof maxParticipants === "number" &&
            maxParticipants > 0 &&
            typeof participantCount === "number" &&
            participantCount >= maxParticipants
        );
    };

    const renderFullAction = (tournament: Tournament) => (
        <Tooltip content="Participant limit reached.">
            <Button type="primary" onClick={() => handleView(tournament)}>
                <IconEye /> View Tournament
            </Button>
        </Tooltip>
    );

    const tournamentData: {label?: ReactNode; value?: ReactNode}[] = selectedTournament
        ? [
              {
                  label: "Registration Price",
                  value: <div>RM{selectedTournament.registration_fee}</div>,
              },
              {
                  label: "Member Registration Price",
                  value: <div>RM{selectedTournament.member_registration_fee}</div>,
              },
              {
                  label: "Location",
                  value: (
                      <div>
                          {selectedTournament.address} ({selectedTournament.country?.join(" / ")})
                      </div>
                  ),
              },
              {
                  label: "Venue",
                  value: <div>{selectedTournament.venue}</div>,
              },
              {
                  label: "Max Participants",
                  value: (
                      <div>{selectedTournament.max_participants === 0 ? "No Limit" : selectedTournament.max_participants}</div>
                  ),
              },
          ]
        : [];

    const updateBracketCriteria = (
        bracketIndex: number,
        criteriaIndex: number,
        updater: (criteria: FinalCriterionWithId) => void,
    ) => {
        const updated = [...ageBrackets];
        const targetBracket = updated[bracketIndex];
        if (!targetBracket) {
            return;
        }
        targetBracket.final_criteria ??= [];
        const targetCriteria = targetBracket.final_criteria[criteriaIndex];
        if (!targetCriteria) {
            return;
        }
        updater(targetCriteria);
        setAgeBrackets(updated);
    };

    const updateBracketField = (bracketIndex: number, updater: (bracket: AgeBracketWithId) => void) => {
        const updated = [...ageBrackets];
        const targetBracket = updated[bracketIndex] as AgeBracketWithId | undefined;
        if (!targetBracket) {
            return;
        }
        updater(targetBracket);
        setAgeBrackets(updated);
    };

    const handleBracketNameChange = (bracketIndex: number, value: string) => {
        updateBracketField(bracketIndex, (bracket) => {
            bracket.name = value;
        });
    };

    const handleBracketMinAgeChange = (bracketIndex: number, value?: number) => {
        updateBracketField(bracketIndex, (bracket) => {
            bracket.min_age = value ?? 0;
        });
    };

    const handleBracketMaxAgeChange = (bracketIndex: number, value?: number) => {
        updateBracketField(bracketIndex, (bracket) => {
            bracket.max_age = value ?? 0;
        });
    };

    const handleCriteriaClassificationChange = (
        bracketIndex: number,
        criteriaIndex: number,
        value: FinalCriterion["classification"],
    ) => {
        updateBracketCriteria(bracketIndex, criteriaIndex, (targetCriteria) => {
            targetCriteria.classification = value;
        });
    };

    const handleCriteriaNumberChange = (bracketIndex: number, criteriaIndex: number, value?: number) => {
        updateBracketCriteria(bracketIndex, criteriaIndex, (targetCriteria) => {
            targetCriteria.number = value ?? 0;
        });
    };

    const removeBracketCriteria = (bracketIndex: number, criteriaIndex: number) => {
        const updated = [...ageBrackets];
        const targetBracket = updated[bracketIndex];
        if (!targetBracket?.final_criteria) {
            return;
        }
        targetBracket.final_criteria.splice(criteriaIndex, 1);
        setAgeBrackets(updated);
    };

    const addBracketCriteria = (bracketIndex: number) => {
        const updated = [...ageBrackets];
        const targetBracket = updated[bracketIndex];
        if (!targetBracket) {
            return;
        }
        targetBracket.final_criteria ??= [];
        targetBracket.final_criteria.push({
            classification: "intermediate",
            number: 10,
            _tempId: crypto.randomUUID(),
        } as FinalCriterionWithId);
        setAgeBrackets(updated);
    };

    // Filter tournaments based on search term and date range
    const filterTournaments = (tournaments: Tournament[]) => {
        return tournaments.filter((tournament) => {
            const globalId = user?.global_id;
            const isAssignedStaff = globalId && (globalId === tournament.editor || globalId === tournament.recorder);
            if (tournament.isDraft && !isAdmin && !isAssignedStaff) {
                return false;
            }
            // Search filter
            const matchesSearch =
                !searchTerm ||
                (tournament.name?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false) ||
                (tournament.country?.[0]?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false) ||
                (tournament.country?.[1]?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false) ||
                (tournament.venue?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false);

            // Date filter
            const matchesDate =
                !dateFilter ||
                !dateFilter[0] ||
                !dateFilter[1] ||
                (tournament.start_date &&
                    (() => {
                        const startDate =
                            tournament.start_date instanceof Timestamp ? tournament.start_date.toDate() : tournament.start_date;
                        // Set filter start to 00:00:00 of the selected start date
                        const filterStart = dateFilter[0].startOf("day").toDate();
                        // Set filter end to 00:00:00 of the next day (includes entire end date)
                        const filterEnd = dateFilter[1].add(1, "day").startOf("day").toDate();
                        return startDate >= filterStart && startDate < filterEnd;
                    })());

            return matchesSearch && matchesDate;
        });
    };

    const filteredCurrentTournaments = filterTournaments(currentTournaments);
    const filteredHistoryTournaments = filterTournaments(historyTournaments);

    const columns: (TableColumnProps<(typeof currentTournaments)[number]> | false)[] = [
        {
            title: "Name",
            dataIndex: "name",
            width: 200,
        },
        {
            title: "Country / State",
            dataIndex: "country",
            width: 300,
            render: (country: string[]) => {
                const countryName = country[0];
                const state = country[1];
                return (
                    <span className="country-cell">
                        <CountryFlag country={countryName} size="sm" />
                        <span>
                            {countryName} / {state}
                        </span>
                    </span>
                );
            },
        },

        {
            title: "Registration Start",
            dataIndex: "registration_start_date",
            width: 180,
            render: (value: Timestamp) => value?.toDate?.().toLocaleDateString("en-GB") ?? "-",
        },
        {
            title: "Registration End",
            dataIndex: "registration_end_date",
            width: 180,
            render: (value: Timestamp) => value?.toDate?.().toLocaleDateString("en-GB") ?? "-",
        },
        {
            title: "Tournament Start",
            dataIndex: "start_date",
            width: 180,
            render: (value: Timestamp) => value?.toDate?.().toLocaleDateString("en-GB") ?? "-",
        },
        {
            title: "Status",
            dataIndex: "status",
            width: 200,
            render: (status: string, tournament: Tournament) => {
                let color: string | undefined;
                let displayText: string = status;
                let userHasRegistered = false;
                let registrationStatus: string | undefined;
                let rejectionReason: string | undefined;
                let tooltipMessage = "";
                const tournamentFull = isTournamentFull(tournament);
                const isActiveOrEnded = tournament.status === "On Going" || tournament.status === "End";

                if (tournament.isDraft) {
                    color = "gray";
                    displayText = "Draft";
                    return (
                        <Tooltip content="Draft">
                            <Tag color={color}>{displayText}</Tag>
                        </Tooltip>
                    );
                }

                if (status === "Up Coming") {
                    color = "gold";
                } else if (status === "On Going") {
                    color = "arcoblue";
                } else if (status === "Close Registration") {
                    color = "orange";
                } else if (status === "End") {
                    color = "gray";
                }

                if (user) {
                    const authoritativeRegistration = registrationsByTournament[tournament.id ?? ""];
                    userHasRegistered =
                        Boolean(authoritativeRegistration) ||
                        (registrationLookupState === "error" && hasRegistered(user, tournament.id ?? ""));
                    if (userHasRegistered) {
                        // Get the user's registration details
                        const userRegistration = getUserRegistration(user, tournament.id ?? "");
                        registrationStatus = authoritativeRegistration?.registration_status ?? userRegistration?.status;
                        rejectionReason = authoritativeRegistration?.rejection_reason ?? userRegistration?.rejection_reason ?? "";
                    }
                }

                if (userHasRegistered && registrationStatus) {
                    // Show registration status instead of tournament status
                    if (registrationStatus === "pending") {
                        color = "blue";
                        displayText = "Pending";
                        tooltipMessage =
                            "Your registration is pending approval. Please contact us if you need to update your registration details.";
                    } else if (registrationStatus === "approved") {
                        if (tournament.status === "On Going") {
                            color = "arcoblue";
                            displayText = "On Going";
                            tooltipMessage = "Your registration is approved. The tournament is currently running.";
                        } else if (tournament.status === "End") {
                            color = "gray";
                            displayText = "End";
                            tooltipMessage = "Your registration is approved. The tournament has ended.";
                        } else {
                            color = "green";
                            displayText = "Approved";
                            tooltipMessage =
                                "Your registration has been approved! Contact us if you need to make any changes to your registration.";
                        }
                    } else if (registrationStatus === "rejected") {
                        color = "red";
                        displayText = "Rejected";
                        tooltipMessage = rejectionReason ? `Rejected: ${rejectionReason}` : "Your registration was rejected.";
                    }
                } else if (tournamentFull && !isActiveOrEnded) {
                    color = "red";
                    displayText = "Full";
                    tooltipMessage = "Participant limit reached.";
                }

                return (
                    <Tooltip content={tooltipMessage || displayText}>
                        <Tag color={color}>{displayText}</Tag>
                    </Tooltip>
                );
            },
        },
        {
            title: "Action",
            dataIndex: "action",
            width: 220,
            render: (_: unknown, tournament: Tournament) => {
                const tournamentFull = isTournamentFull(tournament);
                const isActiveOrEnded = tournament.status === "On Going" || tournament.status === "End";
                if (!user) {
                    if (tournamentFull && !isActiveOrEnded) {
                        return renderFullAction(tournament);
                    }
                    return (
                        <Dropdown.Button
                            type="primary"
                            trigger={["click"]}
                            buttonProps={{
                                loading: loading,
                                onClick: () => handleRegister(tournament.id ?? ""),
                            }}
                            droplist={
                                <div
                                    className={`bg-white flex flex-col py-2 border border-solid border-gray-200 rounded-lg shadow-lg`}
                                >
                                    <Button
                                        type="text"
                                        loading={loading}
                                        className={`text-left`}
                                        onClick={() => handleView(tournament)}
                                    >
                                        <IconEye /> View Tournament
                                    </Button>
                                </div>
                            }
                        >
                            Register
                        </Dropdown.Button>
                    );
                }

                const isEditor = user?.roles?.edit_tournament || user?.global_id === tournament?.editor;
                const isRecorder = user?.global_id === tournament?.recorder;
                const canManage = isEditor || isRecorder;

                if (canManage) {
                    if (tournament.status === "On Going") {
                        return (
                            <Dropdown.Button
                                type="primary"
                                trigger={["click"]}
                                onClick={() => navigate(`/tournaments/${tournament.id}/start/record`)}
                                droplist={
                                    <div
                                        className={`bg-white flex flex-col py-2 border border-solid border-gray-200 rounded-lg shadow-lg`}
                                    >
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleView(tournament)}
                                        >
                                            <IconEye /> View Tournament
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleCopyRegisterLink(tournament.id ?? "")}
                                        >
                                            <IconCopy /> Copy Register Link
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => navigate(`/tournaments/${tournament.id}/registrations`)}
                                        >
                                            <IconEye /> View Registration List
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => navigate(`/tournaments/${tournament.id}/participants`)}
                                        >
                                            <IconUser /> Participant List
                                        </Button>
                                        {isEditor && (
                                            <>
                                                <Button
                                                    type="text"
                                                    loading={loading}
                                                    className={`text-left`}
                                                    onClick={() => handleEdit(tournament)}
                                                >
                                                    <IconEdit /> Edit
                                                </Button>
                                                <Button
                                                    type="text"
                                                    status="danger"
                                                    loading={loading}
                                                    className={`text-left`}
                                                    onClick={() => handleDelete(tournament)}
                                                >
                                                    <IconDelete /> Delete
                                                </Button>
                                            </>
                                        )}
                                    </div>
                                }
                                buttonProps={{
                                    loading: loading,
                                }}
                            >
                                <IconPlayArrow />
                                Record
                            </Dropdown.Button>
                        );
                    }

                    // Only editors can start tournaments
                    if (!isEditor) {
                        return (
                            <Dropdown.Button
                                type="primary"
                                trigger={["click"]}
                                disabled={!tournament.isDraft}
                                onClick={() => handleView(tournament)}
                                droplist={
                                    <div
                                        className={`bg-white flex flex-col py-2 border border-solid border-gray-200 rounded-lg shadow-lg`}
                                    >
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleView(tournament)}
                                        >
                                            <IconEye /> View Tournament
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleCopyRegisterLink(tournament.id ?? "")}
                                        >
                                            <IconCopy /> Copy Register Link
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => navigate(`/tournaments/${tournament.id}/registrations`)}
                                        >
                                            <IconEye /> View Registration List
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => navigate(`/tournaments/${tournament.id}/participants`)}
                                        >
                                            <IconUser /> Participant List
                                        </Button>
                                    </div>
                                }
                            >
                                View
                            </Dropdown.Button>
                        );
                    }

                    return (
                        <Popconfirm
                            title="Start Tournament"
                            content="Are you sure you want to start this tournament?"
                            onOk={async () => {
                                if (user && tournament.id) {
                                    try {
                                        setLoading(true);
                                        await updateTournamentStatus(user, tournament.id, "On Going");
                                        await fetchTournaments();
                                        Message.success("Tournament started successfully!");

                                        try {
                                            await updateTeamNamesForTournament(tournament.id);
                                        } catch (error) {
                                            console.error("Failed to synchronize team details after starting tournament:", error);
                                            Message.warning(
                                                "Tournament started, but team details could not be synchronized. Please try again from the tournament page.",
                                            );
                                        }

                                        navigate(`/tournaments/${tournament.id}/start/record`);
                                    } catch (error) {
                                        console.error("Failed to start tournament:", error);
                                        Message.error("Failed to start tournament.");
                                    } finally {
                                        setLoading(false);
                                    }
                                }
                            }}
                            onCancel={() => setLoading(false)}
                            okText="Start"
                            cancelText="Cancel"
                            okButtonProps={{type: "primary"}}
                        >
                            <Dropdown.Button
                                type="primary"
                                trigger={["click"]}
                                droplist={
                                    <div
                                        className={`bg-white flex flex-col py-2 border border-solid border-gray-200 rounded-lg shadow-lg`}
                                    >
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleView(tournament)}
                                        >
                                            <IconEye /> View Tournament
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleCopyRegisterLink(tournament.id ?? "")}
                                        >
                                            <IconCopy /> Copy Register Link
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => navigate(`/tournaments/${tournament.id}/registrations`)}
                                        >
                                            <IconEye /> View Registration List
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => navigate(`/tournaments/${tournament.id}/participants`)}
                                        >
                                            <IconUser /> Participant List
                                        </Button>
                                        <Button
                                            type="text"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleEdit(tournament)}
                                        >
                                            <IconEdit /> Edit
                                        </Button>
                                        <Button
                                            type="text"
                                            status="danger"
                                            loading={loading}
                                            className={`text-left`}
                                            onClick={() => handleDelete(tournament)}
                                        >
                                            <IconDelete /> Delete
                                        </Button>
                                    </div>
                                }
                                buttonProps={{
                                    loading: loading,
                                }}
                            >
                                <IconPlayArrow />
                                Start
                            </Dropdown.Button>
                        </Popconfirm>
                    );
                }

                const authoritativeRegistration = registrationsByTournament[tournament.id ?? ""];
                const alreadyRegistered =
                    Boolean(authoritativeRegistration) ||
                    (registrationLookupState === "error" && hasRegistered(user, tournament.id ?? ""));

                if (alreadyRegistered) {
                    return (
                        <Dropdown.Button
                            type="primary"
                            trigger={["click"]}
                            buttonProps={{
                                loading: loading,
                                onClick: () => navigate(`/tournaments/${tournament.id}/register/${user.global_id}/view`),
                            }}
                            droplist={
                                <div
                                    className={`bg-white flex flex-col py-2 border border-solid border-gray-200 rounded-lg shadow-lg`}
                                >
                                    <Button
                                        type="text"
                                        loading={loading}
                                        className={`text-left`}
                                        onClick={() => handleView(tournament)}
                                    >
                                        <IconEye /> View Tournament
                                    </Button>
                                </div>
                            }
                        >
                            <IconEye /> View Registration
                        </Dropdown.Button>
                    );
                }
                if (!tournament.registration_start_date || !tournament.registration_end_date) {
                    return;
                }
                if (registrationLookupState === "loading" || registrationLookupState === "idle") {
                    return (
                        <Button type="primary" loading disabled>
                            Checking registration
                        </Button>
                    );
                }
                if (registrationLookupState === "error") {
                    return (
                        <Tooltip content="Unable to confirm your registration status. Please refresh and try again.">
                            <Button type="primary" disabled>
                                Registration unavailable
                            </Button>
                        </Tooltip>
                    );
                }
                if (tournamentFull && !isActiveOrEnded) {
                    return renderFullAction(tournament);
                }
                if (tournament.registration_end_date > Timestamp.now()) {
                    return (
                        <Dropdown.Button
                            type="primary"
                            trigger={["click"]}
                            buttonProps={{
                                loading: loading,
                                onClick: () => handleRegister(tournament.id ?? ""),
                            }}
                            droplist={
                                <div
                                    className={`bg-white flex flex-col py-2 border border-solid border-gray-200 rounded-lg shadow-lg`}
                                >
                                    <Button
                                        type="text"
                                        loading={loading}
                                        className={`text-left`}
                                        onClick={() => handleView(tournament)}
                                    >
                                        <IconEye /> View Tournament
                                    </Button>
                                </div>
                            }
                        >
                            Register
                        </Dropdown.Button>
                    );
                }
                return (
                    <Dropdown.Button
                        type="primary"
                        trigger={["click"]}
                        droplist={
                            <div
                                className={`bg-white flex flex-col py-2 border border-solid border-gray-200 rounded-lg shadow-lg`}
                            >
                                <Button
                                    type="text"
                                    loading={loading}
                                    className={`text-left`}
                                    onClick={() => handleView(tournament)}
                                >
                                    <IconEye /> View Tournament
                                </Button>
                            </div>
                        }
                    >
                        <Popover
                            content={
                                <span>
                                    <p>This tournament has ended registration.</p>
                                </span>
                            }
                        >
                            Register
                        </Popover>
                    </Dropdown.Button>
                );
            },
        },
    ];

    const loadTournamentEvents = async (tournamentId: string) => {
        setEventsLoading(true);
        try {
            const events = await fetchTournamentEvents(tournamentId);
            const normalizedEvents = events.map(cloneEvent);
            setSelectedTournamentEvents(normalizedEvents);
            form.setFieldValue("events", normalizedEvents);
        } catch (error) {
            console.error("Failed to fetch tournament events", error);
            Message.error("Unable to load tournament events.");
            setSelectedTournamentEvents([]);
            form.setFieldValue("events", []);
        } finally {
            setEventsLoading(false);
        }
    };

    const fetchTournaments = async () => {
        setLoading(true);
        try {
            const [currentList, historyList] = await Promise.all([
                fetchTournamentsByType("current"),
                fetchTournamentsByType("history"),
            ]);
            setCurrentTournaments(currentList);
            setHistoryTournaments(historyList);
        } catch (error) {
            console.error("Failed to fetch tournaments:", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        let active = true;
        if (!user?.id && !user?.global_id) {
            setRegistrationsByTournament({});
            setRegistrationLookupState("idle");
            return () => {
                active = false;
            };
        }

        setRegistrationLookupState("loading");
        fetchRegistrationsForUser(user.id, user.global_id)
            .then((registrations) => {
                if (!active) return;
                setRegistrationsByTournament(
                    registrations.reduce<Record<string, Registration>>((result, registration) => {
                        if (registration.tournament_id && !result[registration.tournament_id]) {
                            result[registration.tournament_id] = registration;
                        }
                        return result;
                    }, {}),
                );
                setRegistrationLookupState("ready");
            })
            .catch((error) => {
                console.error("Failed to load authoritative registration status:", error);
                if (active) setRegistrationLookupState("error");
            });

        return () => {
            active = false;
        };
    }, [user?.id, user?.global_id]);

    const handleSubmit = async (values: TournamentFormData) => {
        if (!selectedTournament?.id) return;
        setLoading(true);

        try {
            if (!user) return;

            const countryPath = values.country ?? [];
            if (!isValidCountryPath(countryPath)) {
                Message.error("Selected address does not match a valid country/state option. Please adjust manually.");
                setLoading(false);
                return;
            }

            const rawEvents = values.events ?? [];

            // Check for duplicate event type + code + gender combinations
            const eventSignatures = new Map<string, number>();
            for (let i = 0; i < rawEvents.length; i++) {
                const event = rawEvents[i];
                if (event.type) {
                    const normalizedCodes = normalizeDraftEventCodes(event.codes);
                    const genderKey = normalizeEventGender(event.gender);
                    for (const code of normalizedCodes) {
                        const signature = `${event.type}-${code}-${genderKey}`;
                        if (eventSignatures.has(signature)) {
                            Message.error(
                                `Duplicate event found: ${event.type} with code ${code} and gender ${genderKey}. Each event type, code, and gender combination must be unique.`,
                            );
                            setLoading(false);
                            return;
                        }
                        eventSignatures.set(signature, i);
                    }
                }
            }

            const sanitizedEvents: TournamentEvent[] = [];
            const invalidEvents: string[] = [];

            for (let i = 0; i < rawEvents.length; i++) {
                const rawEvent = rawEvents[i];
                const {
                    __prevType: _ignored,
                    age_brackets,
                    id,
                    type,
                    codes,
                    teamSize,
                    gender,
                    max_participants,
                    additional_fee_enabled,
                    additional_fee,
                } = rawEvent;

                if (!isTournamentEventType(type)) {
                    invalidEvents.push(`Event ${i + 1}: Invalid event type "${type}"`);
                    continue;
                }

                // Ensure codes is an array before filtering
                const normalizedCodes = normalizeDraftEventCodes(codes);
                if (normalizedCodes.length === 0) {
                    invalidEvents.push(`Event ${i + 1}: No valid event codes selected for "${type}"`);
                    continue;
                }

                // Preserve existing event ID, don't generate new one
                const sanitizedEvent: TournamentEvent = {
                    id: id || crypto.randomUUID(), // Use existing ID or generate only if truly missing
                    type,
                    gender: normalizeEventGender(gender),
                    codes: normalizedCodes,
                    age_brackets: cloneAgeBrackets(age_brackets ?? DEFAULT_AGE_BRACKET),
                };

                if (typeof teamSize === "number") {
                    sanitizedEvent.teamSize = teamSize;
                }
                if (typeof max_participants === "number") {
                    sanitizedEvent.max_participants = max_participants;
                }
                sanitizedEvent.additional_fee_enabled = additional_fee_enabled === true;
                if (additional_fee_enabled === true && typeof additional_fee === "number" && additional_fee >= 0) {
                    sanitizedEvent.additional_fee = additional_fee;
                }

                sanitizedEvents.push(sanitizedEvent);
            }

            if (invalidEvents.length > 0) {
                Message.error("Cannot save tournament. Cannot have same events in a tournament");
                setLoading(false);
                return;
            }

            if (sanitizedEvents.length === 0) {
                Message.error("Please configure at least one valid event.");
                setLoading(false);
                return;
            }

            const startDate =
                values.date_range[0] instanceof Date
                    ? Timestamp.fromDate(values.date_range[0])
                    : Timestamp.fromDate(values.date_range[0].toDate());

            const endDate =
                values.date_range[1] instanceof Date
                    ? Timestamp.fromDate(values.date_range[1])
                    : Timestamp.fromDate(values.date_range[1].toDate());

            const registrationStartDate =
                values.registration_date_range[0] instanceof Date
                    ? Timestamp.fromDate(values.registration_date_range[0])
                    : Timestamp.fromDate(values.registration_date_range[0].toDate());
            const registrationEndDate =
                values.registration_date_range[1] instanceof Date
                    ? Timestamp.fromDate(values.registration_date_range[1])
                    : Timestamp.fromDate(values.registration_date_range[1].toDate());

            const agendaFile = form.getFieldValue("agenda");
            const logoFile = form.getFieldValue("logo");

            let agendaUrl = selectedTournament?.agenda ?? "";
            let logoUrl = selectedTournament?.logo ?? "";

            if (agendaFile instanceof File) {
                agendaUrl = await uploadFile(agendaFile, `agendas`, `${selectedTournament.id}`);
            } else if (agendaFile === null) {
                agendaUrl = "";
            }
            if (logoFile instanceof File) {
                logoUrl = await uploadFile(logoFile, `logos`, `${selectedTournament.id}`);
            } else if (logoFile === null) {
                if (selectedTournament?.id) {
                    await deleteFile(`logos/${selectedTournament.id}`);
                }
                logoUrl = "";
            }

            // Handle payment methods with QR code uploads
            const rawPaymentMethods = (form.getFieldValue("payment_methods") ?? []) as Array<
                PaymentMethod & {qr_code_file?: File}
            >;
            const processedPaymentMethods: PaymentMethod[] = [];

            for (const method of rawPaymentMethods) {
                let qrCodeUrl = method.qr_code_image || "";

                if (method.qr_code_file instanceof File) {
                    qrCodeUrl = await uploadFile(
                        method.qr_code_file,
                        `payment_qr_codes`,
                        `${selectedTournament.id}_${method.id}`,
                    );
                }

                processedPaymentMethods.push({
                    id: method.id,
                    qr_code_image: qrCodeUrl || null,
                    account_name: method.account_name,
                    account_number: method.account_number,
                    description: method.description || null,
                });
            }

            await saveTournamentEvents(selectedTournament.id, sanitizedEvents);
            const persistedEvents = sanitizedEvents.map((event) => cloneEvent(event));
            setSelectedTournamentEvents(persistedEvents);
            form.setFieldValue("events", persistedEvents);

            // Check if tournament is ongoing or ended - restrict name and location changes
            const isOngoingOrEnded = selectedTournament.status === "On Going" || selectedTournament.status === "End";

            await updateTournament(user, selectedTournament.id, {
                name: isOngoingOrEnded ? selectedTournament.name : values.name,
                start_date: startDate,
                end_date: endDate,
                country: isOngoingOrEnded ? selectedTournament.country : values.country,
                venue: isOngoingOrEnded ? selectedTournament.venue : values.venue,
                address: isOngoingOrEnded ? selectedTournament.address : values.address,
                registration_start_date: registrationStartDate,
                registration_end_date: registrationEndDate,
                max_participants: values.max_participants,
                status: values.status,
                editor: values.editor ?? null,
                recorder: values.recorder ?? null,
                isDraft: values.isDraft ?? false,
                description: values.description ?? null,
                registration_fee: values.registration_fee,
                member_registration_fee: values.member_registration_fee,
                payment_methods: processedPaymentMethods.length > 0 ? processedPaymentMethods : null,
                agenda: agendaUrl || null,
                logo: logoUrl || null,
            });
            setEditModalVisible(false);
            await fetchTournaments();

            if (isOngoingOrEnded) {
                Message.warning("Tournament name and location cannot be changed for ongoing or completed tournaments.");
            } else {
                Message.success("Tournament updated successfully!");
            }
        } catch (error) {
            console.error(error);
            Message.error("Failed to update tournament.");
        } finally {
            setLoading(false);
        }
    };
    const handleEdit = (tournament: Tournament) => {
        setSelectedTournament(tournament);
        setEditModalVisible(true);
        setSelectedTournamentEvents([]);
        form.setFieldValue("events", []);
        if (tournament.id) {
            void loadTournamentEvents(tournament.id);
        } else {
            const fallbackEvents = DEFAULT_EVENTS.map((event) => cloneEvent(event));
            setSelectedTournamentEvents(fallbackEvents);
            form.setFieldValue("events", fallbackEvents);
        }
    };

    const handleView = (tournament: Tournament) => {
        void navigate(`/tournaments/${tournament.id}/view`);
    };

    const handleDelete = (tournament: Tournament) => {
        Modal.confirm({
            title: "Delete Confirmation",
            content: `Are you sure you want to delete the tournament "${tournament.name}"?`,
            okText: "Yes",
            cancelText: "Cancel",
            onOk: async () => {
                try {
                    setLoading(true);
                    if (!user) {
                        Message.error("You must be logged in to delete a tournament.");
                        return;
                    }
                    await deleteTournamentById(user, tournament?.id ?? "");
                    Message.success("Tournament deleted successfully.");
                    await fetchTournaments();
                } catch (error) {
                    Message.error("Failed to delete tournament.");
                    console.error(error);
                } finally {
                    setLoading(false);
                }
            },
        });
    };

    const handleRegister = (tournamentId: string) => {
        if (!user) {
            setLoginModalVisible(true);
            return;
        }
        if (!tournamentId) {
            Message.error("Invalid tournament ID.");
            return;
        }
        void navigate(`/tournaments/${tournamentId}/register`);
    };

    const handleCopyRegisterLink = async (tournamentId?: string) => {
        if (!tournamentId) {
            Message.error("Invalid tournament ID.");
            return;
        }
        const registerLink = `${globalThis.location.origin}/tournaments/${tournamentId}/view`;
        try {
            await navigator.clipboard.writeText(registerLink);
            Message.success("Register link copied.");
        } catch (error) {
            console.error("Failed to copy register link:", error);
            Message.error("Failed to copy register link.");
        }
    };

    useEffect(() => {
        if (selectedTournament) {
            setAgendaUploadList(
                selectedTournament.agenda
                    ? [
                          {
                              uid: "agenda-url",
                              name: "Agenda.pdf",
                              url: selectedTournament.agenda,
                              status: "done",
                          },
                      ]
                    : [],
            );

            setLogoUploadList(
                selectedTournament.logo
                    ? [
                          {
                              uid: "logo-url",
                              name: "Logo.png",
                              url: selectedTournament.logo,
                              status: "done",
                          },
                      ]
                    : [],
            );
            form.setFieldsValue({
                name: selectedTournament.name,
                country: selectedTournament.country,
                registration_fee: selectedTournament.registration_fee,
                member_registration_fee: selectedTournament.member_registration_fee,
                venue: selectedTournament.venue,
                address: selectedTournament.address,
                max_participants: selectedTournament.max_participants,
                editor: selectedTournament.editor,
                recorder: selectedTournament.recorder,
                isDraft: selectedTournament.isDraft ?? false,
                date_range: [
                    selectedTournament.start_date instanceof Timestamp
                        ? dayjs(selectedTournament.start_date.toDate())
                        : dayjs(selectedTournament.start_date),
                    selectedTournament.end_date instanceof Timestamp
                        ? dayjs(selectedTournament.end_date.toDate())
                        : dayjs(selectedTournament.end_date),
                ],
                registration_date_range: [
                    selectedTournament.registration_start_date instanceof Timestamp
                        ? dayjs(selectedTournament.registration_start_date.toDate())
                        : dayjs(selectedTournament.registration_start_date),
                    selectedTournament.registration_end_date instanceof Timestamp
                        ? dayjs(selectedTournament.registration_end_date.toDate())
                        : dayjs(selectedTournament.registration_end_date),
                ],
                events: selectedTournamentEvents.length > 0 ? selectedTournamentEvents : [],
                description: selectedTournament.description ?? "",
                agenda: selectedTournament.agenda ?? null,
                logo: selectedTournament.logo ?? null,
                payment_methods: selectedTournament.payment_methods ?? [],
            });
        }
    }, [selectedTournament, selectedTournamentEvents, form]);

    useMount(() => {
        if (mountedRef.current) return;
        mountedRef.current = true;
        void fetchTournaments();
    });

    const renderTournamentCard = (tournament: Tournament) => {
        const startDate = tournament.start_date instanceof Timestamp ? tournament.start_date.toDate() : tournament.start_date;
        const country = Array.isArray(tournament.country) ? tournament.country.filter(Boolean).join(" / ") : tournament.country;
        return (
            <div key={tournament.id} className="tournament-mobile-card">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="font-semibold text-base break-words">{tournament.name}</div>
                        <div className="country-cell text-sm text-gray-500 break-words">
                            <CountryFlag
                                country={Array.isArray(tournament.country) ? tournament.country[0] : tournament.country}
                                size="sm"
                            />
                            <span>{country || "Location TBC"}</span>
                        </div>
                    </div>
                    <Tag color={tournament.isDraft || tournament.status === "End" ? "gray" : "arcoblue"}>
                        {tournament.isDraft ? "Draft" : tournament.status || "Draft"}
                    </Tag>
                </div>
                <div className="mt-3 text-sm text-gray-600">
                    Starts {startDate ? dayjs(startDate).format("DD MMM YYYY") : "TBC"}
                </div>
                <div className="mt-3 flex flex-col gap-2">
                    <Button type="primary" className="mobile-full-width-button" onClick={() => handleView(tournament)}>
                        <IconEye /> View Tournament
                    </Button>
                    {user?.roles?.edit_tournament ? (
                        <Button type="outline" className="mobile-full-width-button" onClick={() => handleEdit(tournament)}>
                            <IconEdit /> Edit
                        </Button>
                    ) : null}
                </div>
            </div>
        );
    };

    return (
        <div className={`bg-white flex flex-col w-full h-fit gap-4 items-center p-2 md:p-6 xl:p-10 shadow-lg md:rounded-lg`}>
            <MobilePageHeader
                className="tournament-list-heading"
                title="Tournament Management"
                actions={
                    user?.roles?.edit_tournament ? (
                        <div className="tournament-list-create">
                            <Button type="primary" onClick={() => navigate("/tournaments/create")}>
                                Create Tournament
                            </Button>
                        </div>
                    ) : null
                }
            />

            {/* Search and Filter Controls */}
            <div className={`tournament-filter-row mobile-search-filter-row w-full flex flex-col md:flex-row gap-4 items-center`}>
                <Input
                    className="tournament-search flex-1"
                    prefix={<IconSearch />}
                    placeholder="Search by name, country, state, or venue..."
                    value={searchTerm}
                    onChange={(value) => setSearchTerm(value)}
                    allowClear
                />
                <RangePicker
                    className="tournament-date-filter-desktop w-full md:w-auto"
                    prefix={<IconCalendar />}
                    format="DD/MM/YYYY"
                    placeholder={["Start Date", "End Date"]}
                    value={dateFilter ?? undefined}
                    onChange={(value) => {
                        if (value?.[0] && value?.[1]) {
                            setDateFilter([dayjs(value[0]), dayjs(value[1])]);
                        } else {
                            setDateFilter(undefined);
                        }
                    }}
                    allowClear
                />
                <MobileFilterTrigger
                    ref={mobileDateFilterTriggerRef}
                    ariaExpanded={mobileDateFilterVisible}
                    activeCount={dateFilter ? 1 : 0}
                    ariaLabel={`Open tournament date filter${dateFilter ? " (1 active)" : ""}`}
                    icon={<IconCalendar />}
                    onClick={() => {
                        setDateFilterDraft(dateFilter);
                        setMobileDateFilterVisible(true);
                    }}
                />
                {(searchTerm || dateFilter) && (
                    <Button
                        className="tournament-filter-clear"
                        onClick={() => {
                            setSearchTerm("");
                            setDateFilter(undefined);
                        }}
                    >
                        Clear Filters
                    </Button>
                )}
            </div>

            <ResponsiveTabs activeTab={activeTab} onChange={setActiveTab} type="capsule" className={`w-full`}>
                <TabPane key="current" title="Current Tournaments">
                    <div className="tournament-list-table mobile-table-scroll">
                        <Table
                            rowKey="id"
                            columns={columns.filter((e): e is TableColumnProps<Tournament> => !!e)}
                            data={filteredCurrentTournaments}
                            pagination={{pageSize: 10}}
                            className="my-4"
                            loading={loading}
                        />
                    </div>
                    <div className="tournament-list-cards">{filteredCurrentTournaments.map(renderTournamentCard)}</div>
                </TabPane>
                <TabPane key="history" title="Tournament History">
                    <div className="tournament-list-table mobile-table-scroll">
                        <Table
                            rowKey="id"
                            columns={columns.filter((e): e is TableColumnProps<Tournament> => !!e)}
                            data={filteredHistoryTournaments}
                            pagination={{pageSize: 10}}
                            className="my-4"
                            loading={loading}
                        />
                    </div>
                    <div className="tournament-list-cards">{filteredHistoryTournaments.map(renderTournamentCard)}</div>
                </TabPane>
            </ResponsiveTabs>

            <MobileFilterDrawer
                visible={mobileDateFilterVisible}
                title="Tournament filters"
                activeCount={dateFilterDraft ? 1 : 0}
                returnFocusRef={mobileDateFilterTriggerRef}
                onCancel={() => setMobileDateFilterVisible(false)}
                onReset={() => {
                    setDateFilterDraft(undefined);
                }}
                onApply={() => {
                    setDateFilter(dateFilterDraft);
                    setMobileDateFilterVisible(false);
                }}
            >
                <div className="mobile-filter-field">
                    <span>Date range</span>
                    <RangePicker
                        aria-label="Tournament date range"
                        format="DD/MM/YYYY"
                        value={dateFilterDraft ?? undefined}
                        onChange={(value) =>
                            setDateFilterDraft(value?.[0] && value?.[1] ? [dayjs(value[0]), dayjs(value[1])] : undefined)
                        }
                        allowClear
                        style={{width: "100%"}}
                    />
                </div>
            </MobileFilterDrawer>

            <ResponsiveOverlay
                title="Login"
                visible={loginModalVisible}
                onCancel={() => setLoginModalVisible(false)}
                footer={null}
            >
                <LoginForm onClose={() => setLoginModalVisible(false)} />
            </ResponsiveOverlay>

            <ResponsiveOverlay
                title="Edit Tournament"
                visible={editModalVisible}
                onCancel={() => setEditModalVisible(false)}
                className="tournament-edit-overlay"
                desktopWidth="min(95vw, 1100px)"
                mobileMode="fullscreen"
                footer={[
                    <Button key="cancel" onClick={() => setEditModalVisible(false)}>
                        Cancel
                    </Button>,
                    <Button key="save" type="primary" loading={loading} onClick={() => form.submit()}>
                        Save Changes
                    </Button>,
                ]}
            >
                {selectedTournament && (
                    <Spin loading={eventsLoading} block>
                        <div
                            className="tournament-edit-modal-content"
                            ref={editModalContentRef}
                            style={{maxHeight: "70vh", overflowY: "auto", paddingRight: 8}}
                            onScroll={() => {
                                if (editModalContentRef.current) {
                                    scrollPositionRef.current = editModalContentRef.current.scrollTop;
                                }
                            }}
                        >
                            <Form form={form} layout="horizontal" onSubmit={handleSubmit} requiredSymbol={false}>
                                <Form.Item label="Tournament Name" field="name" rules={[{required: true}]}>
                                    <Input
                                        placeholder="Enter tournament name"
                                        disabled={selectedTournament.status === "On Going" || selectedTournament.status === "End"}
                                    />
                                </Form.Item>
                                {(selectedTournament.status === "On Going" || selectedTournament.status === "End") && (
                                    <div style={{marginTop: -16, marginBottom: 16, color: "#ff7d00", fontSize: 12}}>
                                        Tournament name cannot be changed for ongoing or completed tournaments.
                                    </div>
                                )}

                                <Form.Item label="Tournament Date Range" field="date_range" rules={[{required: true}]}>
                                    <RangePicker
                                        format="DD/MM/YYYY HH:mm"
                                        showTime={{
                                            defaultValue: ["08:00", "18:00"],
                                            format: "HH:mm",
                                        }}
                                        style={{width: "100%"}}
                                        disabledDate={(current) => {
                                            const today = dayjs();
                                            return current?.isBefore(today.add(7, "day"), "day");
                                        }}
                                        onChange={handleTournamentDateChange}
                                    />
                                </Form.Item>

                                <Form.Item
                                    label="Country / State"
                                    field="country"
                                    rules={[
                                        {
                                            required: true,
                                            message: "Please select a country/region",
                                        },
                                    ]}
                                >
                                    <Cascader
                                        showSearch
                                        changeOnSelect
                                        allowClear
                                        disabled={selectedTournament.status === "On Going" || selectedTournament.status === "End"}
                                        filterOption={(input, node) => {
                                            return node.label.toLowerCase().includes(input.toLowerCase());
                                        }}
                                        onChange={(val) => {
                                            form.setFieldValue("country", val);
                                        }}
                                        options={countries}
                                        placeholder="Please select location"
                                        expandTrigger="click"
                                    />
                                </Form.Item>

                                {/* Venue */}
                                <Form.Item
                                    label="Venue"
                                    field="venue"
                                    rules={[
                                        {
                                            required: true,
                                            message: "Please input venue",
                                        },
                                    ]}
                                >
                                    <Input
                                        placeholder="Enter venue name"
                                        disabled={selectedTournament.status === "On Going" || selectedTournament.status === "End"}
                                    />
                                </Form.Item>

                                {/* Address */}
                                <Form.Item
                                    label="Address"
                                    field="address"
                                    rules={[
                                        {
                                            required: true,
                                            message: "Please input address",
                                        },
                                    ]}
                                >
                                    <LocationPicker
                                        value={form.getFieldValue("address")}
                                        onChange={(val) => {
                                            if (selectedTournament.status !== "On Going" && selectedTournament.status !== "End") {
                                                form.setFieldValue("address", val);
                                            }
                                        }}
                                        onCountryChange={(countryPath) => {
                                            if (isValidCountryPath(countryPath)) {
                                                form.setFieldValue("country", countryPath);
                                            } else {
                                                Message.warning(
                                                    "This location is not in the selectable list. Please choose manually.",
                                                );
                                                form.resetFields(["country"]);
                                            }
                                        }}
                                    />
                                </Form.Item>
                                {(selectedTournament.status === "On Going" || selectedTournament.status === "End") && (
                                    <div style={{marginTop: -16, marginBottom: 16, color: "#ff7d00", fontSize: 12}}>
                                        Location fields (country, venue, address) cannot be changed for ongoing or completed
                                        tournaments.
                                    </div>
                                )}

                                <Form.Item
                                    label="Registration Date Range"
                                    field="registration_date_range"
                                    rules={[
                                        {
                                            required: true,
                                            message: "Please input registration date",
                                        },
                                    ]}
                                >
                                    <RangePicker
                                        format="DD/MM/YYYY HH:mm"
                                        showTime={{
                                            defaultValue: [dayjs("08:00", "HH:mm"), dayjs("18:00", "HH:mm")],
                                            format: "HH:mm",
                                        }}
                                        style={{width: "100%"}}
                                        disabledDate={(current) => current?.isBefore(dayjs(), "day")}
                                        onChange={handleRangeChangeSmart("registration_date_range")}
                                    />
                                </Form.Item>

                                <Form.Item
                                    label={
                                        <div>
                                            Max Participants
                                            <Tooltip content="0 as no limit">
                                                <IconExclamationCircle
                                                    style={{
                                                        margin: "0 8px",
                                                        color: "rgb(var(--arcoblue-6))",
                                                    }}
                                                />
                                            </Tooltip>
                                        </div>
                                    }
                                    field="max_participants"
                                    rules={[
                                        {
                                            required: true,
                                            message: "Please input maximum participants",
                                        },
                                    ]}
                                >
                                    <InputNumber min={0} style={{width: "100%"}} placeholder="Enter max number of participants" />
                                </Form.Item>

                                <Form.Item
                                    label="Registration Fee"
                                    field="registration_fee"
                                    rules={[
                                        {required: true, message: "Please input registration fee"},
                                        {
                                            validator: (value, callback) => {
                                                callback(getTournamentFeeValidationError(value, "Registration fee"));
                                            },
                                        },
                                    ]}
                                >
                                    <InputNumber min={0} style={{width: "100%"}} placeholder="Enter registration fee" />
                                </Form.Item>

                                <Form.Item
                                    label="Member Registration Fee"
                                    field="member_registration_fee"
                                    rules={[
                                        {required: true, message: "Please input member registration fee"},
                                        {
                                            validator: (value, callback) => {
                                                callback(getTournamentFeeValidationError(value, "Member registration fee"));
                                            },
                                        },
                                    ]}
                                >
                                    <InputNumber min={0} style={{width: "100%"}} placeholder="Enter member registration fee" />
                                </Form.Item>

                                <Form.Item label="Editor ID" field="editor">
                                    <Input placeholder="Enter editor global ID" />
                                </Form.Item>

                                <Form.Item label="Recorder ID" field="recorder">
                                    <Input placeholder="Enter recorder global ID" />
                                </Form.Item>

                                <Form.Item label="Draft" field="isDraft" triggerPropName="checked">
                                    <Switch />
                                </Form.Item>

                                <Form.Item label="Events">
                                    <Form.List field="events">
                                        {(fields, {add, remove}) => (
                                            <>
                                                {fields.map((field, index) => (
                                                    <EventFields
                                                        key={field.key}
                                                        index={index}
                                                        onEditAgeBrackets={handleEditAgeBrackets}
                                                        onRemove={remove}
                                                    />
                                                ))}
                                                <Button
                                                    type="text"
                                                    onClick={() =>
                                                        add({
                                                            id: undefined, // Let backend/database assign the ID
                                                            type: "" as TournamentEvent["type"],
                                                            gender: "Mixed",
                                                            codes: [],
                                                            age_brackets: cloneAgeBrackets(DEFAULT_AGE_BRACKET),
                                                        })
                                                    }
                                                >
                                                    <IconPlus /> Add Event
                                                </Button>
                                            </>
                                        )}
                                    </Form.List>
                                </Form.Item>

                                <Drawer
                                    title="Edit Age Brackets"
                                    visible={ageBracketModalVisible}
                                    onCancel={() => {
                                        setAgeBracketModalVisible(false);
                                        setTimeout(() => {
                                            if (editModalContentRef.current) {
                                                editModalContentRef.current.scrollTop = scrollPositionRef.current;
                                            }
                                        }, 100);
                                    }}
                                    footer={
                                        <div style={{textAlign: "right"}}>
                                            <Button
                                                onClick={() => {
                                                    setAgeBracketModalVisible(false);
                                                    setTimeout(() => {
                                                        if (editModalContentRef.current) {
                                                            editModalContentRef.current.scrollTop = scrollPositionRef.current;
                                                        }
                                                    }, 100);
                                                }}
                                                style={{marginRight: 8}}
                                            >
                                                Cancel
                                            </Button>
                                            <Button
                                                type="primary"
                                                onClick={() => {
                                                    handleSaveAgeBrackets();
                                                    setTimeout(() => {
                                                        if (editModalContentRef.current) {
                                                            editModalContentRef.current.scrollTop = scrollPositionRef.current;
                                                        }
                                                    }, 100);
                                                }}
                                            >
                                                Save
                                            </Button>
                                        </div>
                                    }
                                    afterOpen={() => {
                                        if (editModalContentRef.current) {
                                            scrollPositionRef.current = editModalContentRef.current.scrollTop;
                                        }
                                    }}
                                    autoFocus={false}
                                    focusLock={true}
                                    width={660}
                                    className={`w-full md:max-w-[80vw] lg:max-w-[60vw]`}
                                >
                                    <Form.List field="age_brackets_modal">
                                        {(fields, {add, remove}) => {
                                            return (
                                                <>
                                                    {ageBrackets.map((bracket, id) => {
                                                        // Ensure bracket has a unique ID for React key
                                                        const bracketId =
                                                            (bracket as AgeBracketWithId)._id || `bracket-${id}-${bracket.name}`;

                                                        const isMinError =
                                                            bracket.min_age === null || bracket.min_age > bracket.max_age;

                                                        let minAgeHelp: string | undefined;
                                                        if (bracket.min_age === null) {
                                                            minAgeHelp = "Enter min age";
                                                        } else if (bracket.min_age > bracket.max_age) {
                                                            minAgeHelp = "Min age > Max age";
                                                        }

                                                        // 2）再计算 Max Age 的校验状态和提示文字
                                                        const isMaxError =
                                                            bracket.max_age === null || bracket.max_age < bracket.min_age;

                                                        let maxAgeHelp: string | undefined;
                                                        if (bracket.max_age === null) {
                                                            maxAgeHelp = "Enter max age";
                                                        } else if (bracket.max_age < bracket.min_age) {
                                                            maxAgeHelp = "Max age < Min age";
                                                        }
                                                        const hasBracketName = Boolean(bracket.name);
                                                        return (
                                                            <div key={bracketId} className="border p-4 mb-4 rounded">
                                                                <div className="flex gap-4 mb-4 w-full">
                                                                    <Form.Item
                                                                        label="Bracket Name"
                                                                        required
                                                                        validateStatus={hasBracketName ? undefined : "error"}
                                                                        help={
                                                                            hasBracketName
                                                                                ? undefined
                                                                                : "Please enter bracket name"
                                                                        }
                                                                        className="w-1/3"
                                                                        layout="vertical"
                                                                    >
                                                                        <Input
                                                                            value={bracket.name}
                                                                            onChange={(value) =>
                                                                                handleBracketNameChange(id, value)
                                                                            }
                                                                            placeholder="Bracket Name"
                                                                        />
                                                                    </Form.Item>
                                                                    <Form.Item
                                                                        label="Min Age"
                                                                        required
                                                                        validateStatus={isMinError ? "error" : undefined}
                                                                        help={minAgeHelp}
                                                                        className="w-1/4"
                                                                        layout="vertical"
                                                                    >
                                                                        <InputNumber
                                                                            value={bracket.min_age}
                                                                            min={0}
                                                                            onChange={(value) =>
                                                                                handleBracketMinAgeChange(id, value)
                                                                            }
                                                                            placeholder="Min Age"
                                                                        />
                                                                    </Form.Item>
                                                                    <Form.Item
                                                                        label="Max Age"
                                                                        required
                                                                        validateStatus={isMaxError ? "error" : undefined}
                                                                        help={maxAgeHelp}
                                                                        className="w-1/4"
                                                                        layout="vertical"
                                                                    >
                                                                        <InputNumber
                                                                            value={bracket.max_age}
                                                                            min={0}
                                                                            onChange={(value) =>
                                                                                handleBracketMaxAgeChange(id, value)
                                                                            }
                                                                            placeholder="Max Age"
                                                                        />
                                                                    </Form.Item>
                                                                    <div className="flex items-end pb-8">
                                                                        <Button
                                                                            status="danger"
                                                                            onClick={makeHandleDeleteBracket(id)}
                                                                        >
                                                                            <IconDelete />
                                                                        </Button>
                                                                    </div>
                                                                </div>
                                                                {/* Final Criteria for this age bracket */}
                                                                <div className="mt-4">
                                                                    <h4 className="text-sm font-medium mb-2">
                                                                        Final Criteria for {bracket.name}
                                                                    </h4>
                                                                    {bracket.final_criteria?.map((criteria, criteriaIndex) => {
                                                                        const criteriaWithId = criteria as FinalCriterionWithId;
                                                                        const criteriaKey =
                                                                            criteriaWithId._tempId ||
                                                                            `${bracketId}-criteria-${criteriaIndex}`;

                                                                        return (
                                                                            <div key={criteriaKey} className="flex gap-2 mb-2">
                                                                                <Select
                                                                                    value={criteria.classification}
                                                                                    placeholder="Classification"
                                                                                    onChange={(value) =>
                                                                                        handleCriteriaClassificationChange(
                                                                                            id,
                                                                                            criteriaIndex,
                                                                                            value,
                                                                                        )
                                                                                    }
                                                                                    style={{width: 150}}
                                                                                >
                                                                                    <Select.Option value="advance">
                                                                                        Advanced
                                                                                    </Select.Option>
                                                                                    <Select.Option value="intermediate">
                                                                                        Intermediate
                                                                                    </Select.Option>
                                                                                    <Select.Option value="beginner">
                                                                                        Beginner
                                                                                    </Select.Option>
                                                                                </Select>
                                                                                <InputNumber
                                                                                    value={criteria.number}
                                                                                    placeholder="Number"
                                                                                    min={0}
                                                                                    onChange={(value) =>
                                                                                        handleCriteriaNumberChange(
                                                                                            id,
                                                                                            criteriaIndex,
                                                                                            value,
                                                                                        )
                                                                                    }
                                                                                    style={{width: 100}}
                                                                                />
                                                                                <Button
                                                                                    status="danger"
                                                                                    onClick={() => {
                                                                                        removeBracketCriteria(id, criteriaIndex);
                                                                                    }}
                                                                                >
                                                                                    <IconDelete />
                                                                                </Button>
                                                                            </div>
                                                                        );
                                                                    })}
                                                                    <Button
                                                                        type="text"
                                                                        size="small"
                                                                        onClick={() => addBracketCriteria(id)}
                                                                        disabled={(bracket.final_criteria?.length ?? 0) >= 4}
                                                                    >
                                                                        <IconPlus /> Add Final Criteria
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                    <Button
                                                        type="text"
                                                        onClick={() =>
                                                            setAgeBrackets([
                                                                ...ageBrackets,
                                                                {
                                                                    name: "",
                                                                    min_age: 0,
                                                                    max_age: 0,
                                                                    number_of_participants: 0,
                                                                    final_criteria: getPredefinedFinalCriteria("Individual"),
                                                                    _id: crypto.randomUUID(),
                                                                } as AgeBracketWithId,
                                                            ])
                                                        }
                                                    >
                                                        <IconPlus /> Add Bracket
                                                    </Button>
                                                </>
                                            );
                                        }}
                                    </Form.List>
                                </Drawer>

                                <Form.Item label="Description" field="description">
                                    <MDEditor
                                        value={form.getFieldValue("description")}
                                        onChange={(value) => {
                                            form.setFieldValue("description", value);
                                        }}
                                        height={300}
                                    />
                                </Form.Item>

                                {/* Agenda Upload (PDF) */}
                                <Form.Item
                                    label="Agenda (PDF)"
                                    field="agenda"
                                    extra="Only PDF file allowed"
                                    rules={[{required: false}]}
                                >
                                    <Upload
                                        accept=".pdf"
                                        limit={1}
                                        fileList={agendaUploadList}
                                        onChange={(fileList) => {
                                            if (fileList.length === 0) {
                                                form.setFieldValue("agenda", null);
                                                setAgendaUploadList([]);
                                                return;
                                            }

                                            const rawFile = fileList[0]?.originFile || undefined;
                                            form.setFieldValue("agenda", rawFile);
                                            setAgendaUploadList([
                                                {
                                                    uid: "agenda-file",
                                                    name: rawFile?.name,
                                                    originFile: rawFile,
                                                    status: "done",
                                                },
                                            ]);
                                        }}
                                        showUploadList
                                    />
                                </Form.Item>

                                {/* Logo Upload (Image) */}
                                <Form.Item
                                    label="Tournament Logo"
                                    field="logo"
                                    extra="PNG or JPG file"
                                    rules={[{required: false}]}
                                >
                                    <Upload
                                        accept="image/png,image/jpeg"
                                        limit={1}
                                        fileList={logoUploadList}
                                        onChange={(fileList) => {
                                            if (fileList.length === 0) {
                                                form.setFieldValue("logo", null);
                                                setLogoUploadList([]);
                                                return;
                                            }

                                            const rawFile = fileList[0]?.originFile || undefined;
                                            form.setFieldValue("logo", rawFile);
                                            setLogoUploadList([
                                                {
                                                    uid: "logo-file",
                                                    name: rawFile?.name,
                                                    originFile: rawFile,
                                                    status: "done",
                                                },
                                            ]);
                                        }}
                                        showUploadList
                                        listType="picture-card"
                                        imagePreview
                                    />
                                </Form.Item>

                                {/* Payment Methods */}
                                <Form.Item label="Payment Methods">
                                    <Form.List field="payment_methods">
                                        {(fields, {add, remove}) => (
                                            <>
                                                {fields.map((field, index) => {
                                                    const paymentMethods = form.getFieldValue("payment_methods") || [];
                                                    const currentMethod = paymentMethods[index] || {};

                                                    return (
                                                        <div key={field.key} className="border p-4 mb-4 rounded">
                                                            <div className="flex justify-between items-center mb-3">
                                                                <h4 className="text-sm font-medium">
                                                                    Payment Method {index + 1}
                                                                </h4>
                                                                <Button
                                                                    status="danger"
                                                                    size="small"
                                                                    onClick={() => remove(index)}
                                                                >
                                                                    <IconDelete /> Remove
                                                                </Button>
                                                            </div>

                                                            <Form.Item
                                                                label="Account Name"
                                                                field={`payment_methods[${index}].account_name`}
                                                                rules={[{required: true, message: "Please enter account name"}]}
                                                            >
                                                                <Input placeholder="Enter account holder name" />
                                                            </Form.Item>

                                                            <Form.Item
                                                                label="Account Number"
                                                                field={`payment_methods[${index}].account_number`}
                                                                rules={[{required: true, message: "Please enter account number"}]}
                                                            >
                                                                <Input placeholder="Enter account number" />
                                                            </Form.Item>

                                                            <Form.Item
                                                                label="Description (Optional)"
                                                                field={`payment_methods[${index}].description`}
                                                            >
                                                                <Input.TextArea
                                                                    placeholder="e.g., Bank name, payment platform"
                                                                    rows={2}
                                                                />
                                                            </Form.Item>

                                                            <Form.Item
                                                                label="QR Code Image (Optional)"
                                                                extra="PNG or JPG file for payment QR code"
                                                            >
                                                                <Upload
                                                                    accept="image/png,image/jpeg"
                                                                    limit={1}
                                                                    defaultFileList={
                                                                        currentMethod.qr_code_image
                                                                            ? [
                                                                                  {
                                                                                      uid: `qr-${index}`,
                                                                                      name: "QR Code",
                                                                                      url: currentMethod.qr_code_image,
                                                                                      status: "done" as const,
                                                                                  },
                                                                              ]
                                                                            : []
                                                                    }
                                                                    onChange={(fileList) => {
                                                                        const currentMethods =
                                                                            form.getFieldValue("payment_methods") || [];
                                                                        if (!currentMethods[index]) {
                                                                            currentMethods[index] = {
                                                                                id: crypto.randomUUID(),
                                                                                account_name: "",
                                                                                account_number: "",
                                                                            };
                                                                        }
                                                                        currentMethods[index].qr_code_file =
                                                                            fileList[0]?.originFile || null;
                                                                        form.setFieldValue("payment_methods", currentMethods);
                                                                    }}
                                                                    showUploadList
                                                                    listType="picture-card"
                                                                    imagePreview
                                                                />
                                                            </Form.Item>
                                                        </div>
                                                    );
                                                })}
                                                <Button
                                                    type="dashed"
                                                    long
                                                    onClick={() =>
                                                        add({
                                                            id: crypto.randomUUID(),
                                                            account_name: "",
                                                            account_number: "",
                                                            description: "",
                                                            qr_code_image: null,
                                                        })
                                                    }
                                                >
                                                    <IconPlus /> Add Payment Method
                                                </Button>
                                            </>
                                        )}
                                    </Form.List>
                                </Form.Item>
                            </Form>
                        </div>
                    </Spin>
                )}
            </ResponsiveOverlay>

            <ResponsiveOverlay
                title="View Tournament"
                visible={viewModalVisible}
                onCancel={() => setViewModalVisible(false)}
                className="tournament-view-overlay"
                desktopWidth="min(95vw, 900px)"
                mobileMode="fullscreen"
                footer={<Button onClick={() => setViewModalVisible(false)}>Close</Button>}
            >
                <div className={`flex flex-col items-center`}>
                    <Image src={`${selectedTournament?.logo}`} alt="logo" width={200} />
                    <Descriptions
                        column={1}
                        layout={isSmallScreen ? "vertical" : "horizontal"}
                        title={
                            <Title style={{textAlign: "center", width: "100%"}} heading={3}>
                                {selectedTournament?.name}
                            </Title>
                        }
                        data={tournamentData}
                        style={{marginBottom: 20, width: "100%"}}
                        labelStyle={{
                            textAlign: isSmallScreen ? "left" : "right",
                            paddingRight: isSmallScreen ? 0 : 36,
                            width: isSmallScreen ? "100%" : 160,
                        }}
                        valueStyle={{
                            textAlign: "left",
                            width: "100%",
                            wordBreak: "break-word",
                            overflowWrap: "anywhere",
                        }}
                    />
                    <ResponsiveOverlay
                        title="Tournament Description"
                        visible={descriptionModalVisible}
                        onCancel={() => setDescriptionModalVisible(false)}
                        footer={null}
                        className="tournament-description-modal"
                        desktopWidth="min(95vw, 900px)"
                        mobileMode="fullscreen"
                    >
                        <MDEditor.Markdown remarkPlugins={[remarkBreaks]} source={selectedTournament?.description ?? ""} />
                    </ResponsiveOverlay>
                </div>
            </ResponsiveOverlay>
        </div>
    );
}

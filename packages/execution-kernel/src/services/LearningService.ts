import { LearningEngine } from "../learning/LearningEngine";
import { BehavioralProfileRepository } from "../learning/BehavioralProfileRepository";
import { TelemetryIngestionService } from "../telemetry/TelemetryIngestionService";
import { LearningDTO } from "./dto/LearningDTO";
import { LearningDTOMapper } from "./mappers/LearningDTOMapper";

export class LearningService {
  private static instance: LearningService;

  static getInstance(): LearningService {
    if (!LearningService.instance) {
      LearningService.instance = new LearningService();
    }
    return LearningService.instance;
  }

  async getLearningForUser(userId?: string): Promise<LearningDTO> {
    if (!userId) {
      throw new Error("[SECURITY_VIOLATION]: userId is required for LearningService.getLearningForUser()");
    }

    const [telemetry, persistedProfile] = await Promise.all([
      TelemetryIngestionService.getInstance().ingestTelemetry(userId),
      BehavioralProfileRepository.getInstance().getProfile(userId).catch(() => null),
    ]);
    const observations = telemetry.observations || [];
    const learningOutput = LearningEngine.getInstance().processObservations(
      observations,
      telemetry.generationTimestamp,
      userId
    );

    const activeProfile = persistedProfile
      ? {
        userId,
        preferredWorkHours: learningOutput.activeProfile?.preferredWorkHours ?? { startHour: 0, endHour: 0 },
        preferredSleepWindow: learningOutput.activeProfile?.preferredSleepWindow ?? { startHour: 0, endHour: 0 },
        taskCompletionRate:
          persistedProfile.metrics?.taskCompletionRate ?? learningOutput.activeProfile?.taskCompletionRate ?? 0,
        procrastinationTendency:
          persistedProfile.metrics?.procrastinationTendency ??
          learningOutput.activeProfile?.procrastinationTendency ??
          0,
        executionConsistency: learningOutput.activeProfile?.executionConsistency ?? 0,
        preferredRoutineOrder: learningOutput.activeProfile?.preferredRoutineOrder ?? [],
        preferredDeepWorkDurationMinutes:
          learningOutput.activeProfile?.preferredDeepWorkDurationMinutes ?? 60,
        recoveryTendency: learningOutput.activeProfile?.recoveryTendency ?? 0.5,
        interruptionFrequency: learningOutput.activeProfile?.interruptionFrequency ?? 0.2,
        scheduleStability: learningOutput.activeProfile?.scheduleStability ?? 0.5,
        lastUpdated: learningOutput.activeProfile?.lastUpdated ?? Date.now(),
      }
      : learningOutput.activeProfile;

    // Never leak unscoped global BehaviorPatternLibrary patterns across tenants
    const scopedPatterns = (learningOutput.learnedPatterns || []).filter(
      (p: any) => p?.userId && String(p.userId) === String(userId)
    );

    return LearningDTOMapper.toLearningDTO(
      activeProfile,
      scopedPatterns,
      learningOutput.emittedSignals
    );
  }

  getLearning(): LearningDTO {
    throw new Error("[SECURITY_VIOLATION]: Unscoped LearningService.getLearning() is disabled; use getLearningForUser(userId).");
  }
}

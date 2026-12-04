import { WorldModelV2 } from "../worldv2/WorldModelV2";
import { ExecutionGraph } from "../kernel/ExecutionGraph";
import { LearningEngine } from "../learning/LearningEngine";
import { TelemetryIngestionService } from "../telemetry/TelemetryIngestionService";
import { WorldDTO } from "./dto/WorldDTO";
import { WorldDTOMapper } from "./mappers/WorldDTOMapper";

export class WorldService {
  private static instance: WorldService;

  static getInstance(): WorldService {
    if (!WorldService.instance) {
      WorldService.instance = new WorldService();
    }
    return WorldService.instance;
  }

  async getWorld(userId: string): Promise<WorldDTO> {
    const [graph, telemetry] = await Promise.all([
      ExecutionGraph.buildFromDatabase(userId),
      TelemetryIngestionService.getInstance().ingestTelemetry(userId),
    ]);
    const graphSnapshot = graph.createSnapshot();
    const learningOutput = LearningEngine.getInstance().processObservations(
      telemetry.observations || [],
      telemetry.generationTimestamp,
      userId
    );

    const worldSnapshot = WorldModelV2.getInstance().computeSnapshot({
      userId,
      generationTimestamp: telemetry.generationTimestamp,
      observations: telemetry.observations || [],
      dailyLogs: telemetry.raw14DayLogs || [],
      tasks: telemetry.activeTasks || [],
      goals: telemetry.activeGoals || [],
      quality: telemetry.telemetryQuality,
      personalBaseline: telemetry.personalBaseline ?? null,
      sleepRecovery: telemetry.sleepRecovery ?? null,
      graphSnapshot,
      profile: learningOutput.activeProfile,
      learningSignals: learningOutput.emittedSignals,
    });

    return WorldDTOMapper.toWorldDTO(worldSnapshot);
  }
}

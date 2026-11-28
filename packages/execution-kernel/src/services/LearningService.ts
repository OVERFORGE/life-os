import { LearningEngine } from "../learning/LearningEngine";
import { BehaviorPatternLibrary } from "../learning/BehaviorPatternLibrary";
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
    const observations = userId
      ? (await TelemetryIngestionService.getInstance().ingestTelemetry(userId)).observations || []
      : [];
    const learningOutput = LearningEngine.getInstance().processObservations(observations);
    const patterns = BehaviorPatternLibrary.getInstance().getAllPatterns();

    return LearningDTOMapper.toLearningDTO(
      learningOutput.activeProfile,
      patterns,
      learningOutput.emittedSignals
    );
  }

  getLearning(): LearningDTO {
    const learningOutput = LearningEngine.getInstance().processObservations([]);
    const patterns = BehaviorPatternLibrary.getInstance().getAllPatterns();

    return LearningDTOMapper.toLearningDTO(
      learningOutput.activeProfile,
      patterns,
      learningOutput.emittedSignals
    );
  }
}

// jwt.strategy.ts
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";
import { ExtractJwt, Strategy } from "passport-jwt";  
import config from "src/config";
import { User } from "../user/user.schema";
import { STATUS } from "../user/user.constant";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, "jwt") {
  constructor(@InjectModel(User.name) private readonly userModel: Model<User>) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        
        (req) => {
          // console.log("Request headers:", req?.headers);
          // console.log("Request cookies:", req?.cookies);
          const token = req?.cookies?.accessToken;
          // console.log("Token from cookie:", token);
          return token;
        },
        // Authorization header থেকে extract (fallback)
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: config.jwt_access_secret,
    });
  }

  async validate(payload: any) {


    // console.log("JWT Payload:", payload);
    if (!payload) {
      throw new UnauthorizedException("Invalid token");
    }

    // refresh token দিয়ে API access করা যাবে না
    if (payload.type === "refresh") {
      throw new UnauthorizedException("Invalid token type");
    }

    if (!payload._id || !Types.ObjectId.isValid(payload._id)) {
      throw new UnauthorizedException("Invalid token: Missing user ID...");
    }

    // ✅ প্রতিটি অনুরোধে DB থেকে যাচাই: token stateless হলেও suspend / delete / পাসওয়ার্ড বদলের
    // পর পুরনো token আর চলবে না, আর role সবসময় DB-র বর্তমান মান (token-এ থাকা পুরনো মান নয়)।
    const user = await this.userModel
      .findById(payload._id)
      .select("name email role status isDeleted isEmailVerified tokenVersion")
      .lean();

    if (
      !user ||
      user.isDeleted ||
      !user.isEmailVerified ||
      (user.status ?? STATUS.Active) !== STATUS.Active
    ) {
      throw new UnauthorizedException("Invalid token");
    }

    // tokenVersion বদলে গেলে (পাসওয়ার্ড change/reset, delete) পুরনো token বাতিল।
    // `tv` না থাকা পুরনো token = ভার্সন ০ (আগে থেকে লগইন থাকা ইউজার হঠাৎ logout হবে না)
    if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      throw new UnauthorizedException("Session expired");
    }

    return {
      _id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
    };
  }
}

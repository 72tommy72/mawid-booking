-- Sign in with Google: the linked Google account of a user.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "googleSubject" VARCHAR(255);

-- CreateIndex
CREATE UNIQUE INDEX "User_googleSubject_key" ON "User"("googleSubject");

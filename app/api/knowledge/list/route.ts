import {NextResponse} from "next/server";import {listDocuments} from "@/lib/kb";export const runtime="nodejs";export async function GET(){return NextResponse.json({documents:await listDocuments()});}

import { handleMcpRequest } from "@/lib/mcp/transport";

export const maxDuration = 60;

export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function GET(request: Request) {
  return handleMcpRequest(request);
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request);
}

export async function OPTIONS(request: Request) {
  return handleMcpRequest(request);
}

export async function PUT(request: Request) {
  return handleMcpRequest(request);
}

export async function PATCH(request: Request) {
  return handleMcpRequest(request);
}
